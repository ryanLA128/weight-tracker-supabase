import React, { useEffect, useMemo, useState } from "react";
import {
  LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip,
  ResponsiveContainer, ReferenceLine
} from "recharts";
import { motion } from "framer-motion";
import {
  Save, Upload, Download, Trash2, Pencil, Target, Ruler, Calendar,
  RefreshCcw, LogOut, User as UserIcon, AlertTriangle, Eye, Link2
} from "lucide-react";
import { createClient } from "@supabase/supabase-js";

/**
 * Weight Tracker — Password Auth + Connections (code + overlay)
 * -------------------------------------------------------------
 * Env (Vercel + local .env):
 *   VITE_SUPABASE_URL
 *   VITE_SUPABASE_ANON_KEY
 *
 * Requires tables:
 *   profiles: { id uuid pk -> auth.users.id, email text, unit text, height_cm int, goal_kg numeric, username text }
 *   weights:  { id uuid pk, user_id uuid -> auth.users.id, date date, kg numeric, fat_pct numeric, note text }
 *   connections: { id uuid pk, requester_id uuid, accepter_id uuid nullable, status text, code text unique }
 *
 * RLS should allow:
 *   profiles: owner select/update/insert
 *   weights: owner full, select peer if accepted connection
 *   connections: requester insert/cancel, accept by code by other party, select rows involving me
 */

// ===== Supabase client =======================================================
const SB_URL = (import.meta.env.VITE_SUPABASE_URL || "").trim();
const SB_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();
const hasEnv = Boolean(SB_URL && SB_KEY);
let supabase = null;
if (hasEnv) {
  supabase = createClient(SB_URL, SB_KEY, {
    auth: { persistSession: true, autoRefreshToken: true, storage: localStorage },
  });
}

// ===== Helpers ===============================================================
const KGLB = 2.2046226218;
const toISODate = (d = new Date()) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const parseNum = (v) => (v === "" || v === null || isNaN(Number(v)) ? null : Number(v));
const formatDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString();

// ===== App ===================================================================
export default function App() {
  if (!hasEnv) return <EnvMissing />;

  // Auth
  const [session, setSession] = useState(null);
  const user = session?.user ?? null;

  // Data
  const [entries, setEntries] = useState([]); // {id,user_id,userEmail?,userName?,date,kg,fatPct?,note}
  const [prefs, setPrefs] = useState({ unit: "kg", heightCm: null, goalKg: null, username: "" });
  const [busy, setBusy] = useState(false);

  // View target and overlay
  const [viewUserId, setViewUserId] = useState(null);
  const [showMineOverlay, setShowMineOverlay] = useState(false);

  // Connections
  const [peerIds, setPeerIds] = useState([]); // accepted connections (other user_ids)
  const [peersMeta, setPeersMeta] = useState([]); // [{id,username,email}]

  // Form
  const [form, setForm] = useState({ id: null, date: toISODate(), weight: "", fat: "", note: "" });

  // Connections modal
  const [showConn, setShowConn] = useState(false);

  // ---- Auth lifecycle
  useEffect(() => {
    if (!supabase) return;
    let sub;
    (async () => {
      const { data: { session } } = await supabase.auth.getSession();
      setSession(session || null);
      sub = supabase.auth.onAuthStateChange((_evt, s) => setSession(s));
    })();
    return () => sub?.data?.subscription?.unsubscribe?.();
  }, []);

  useEffect(() => { if (user && !viewUserId) setViewUserId(user.id); }, [user, viewUserId]);

  // ---- Load profile, peers meta & entries (based on viewUserId and overlay)
  useEffect(() => {
    if (!supabase || !user) {
      setEntries([]);
      setPrefs({ unit: "kg", heightCm: null, goalKg: null, username: "" });
      return;
    }
    (async () => {
      setBusy(true);

      // profile
      const { data: prof, error: pErr } = await supabase
        .from("profiles").select("*").eq("id", user.id).maybeSingle();
      if (pErr && pErr.code !== "PGRST116") console.error(pErr);
      if (!prof) {
        await supabase.from("profiles").insert({ id: user.id, email: user.email, unit: "kg", username: null });
        setPrefs({ unit: "kg", heightCm: null, goalKg: null, username: "" });
      } else {
        if (!prof.email && user.email) {
          await supabase.from("profiles").update({ email: user.email }).eq("id", user.id);
        }
        setPrefs({
          unit: prof.unit || "kg",
          heightCm: prof.height_cm ?? null,
          goalKg: prof.goal_kg ?? null,
          username: prof.username ?? ""
        });
      }

      // accepted peer ids
      const { data: conn, error: cErr } = await supabase
        .from("connections")
        .select("requester_id,accepter_id,status")
        .eq("status", "accepted")
        .or(`requester_id.eq.${user.id},accepter_id.eq.${user.id}`);
      if (cErr) console.error(cErr);
      const peers = new Set();
      (conn || []).forEach(r => {
        if (r.requester_id === user.id) peers.add(r.accepter_id);
        if (r.accepter_id === user.id) peers.add(r.requester_id);
      });
      const peerList = [...peers].filter(Boolean);
      setPeerIds(peerList);

      // peers meta
      if (peerList.length) {
        const { data: pmeta, error: pmErr } = await supabase
          .from("profiles").select("id,username,email").in("id", peerList);
        if (pmErr) console.error(pmErr);
        setPeersMeta((pmeta || []).map(r => ({ id: r.id, username: r.username || null, email: r.email || null })));
      } else {
        setPeersMeta([]);
      }

      // entries for selected user and optional overlay (mine)
      const wantMineOverlay = showMineOverlay && viewUserId && user && viewUserId !== user.id;
      const idsToFetch = new Set();
      if (viewUserId) idsToFetch.add(viewUserId);
      if (wantMineOverlay) idsToFetch.add(user.id);

      let q = supabase
        .from("weights")
        .select("id,user_id,date,kg,fat_pct,note,profiles:profiles(email,username)")
        .order("date", { ascending: true });

      if (idsToFetch.size > 0) {
        q = q.in("user_id", Array.from(idsToFetch));
      } else {
        q = q.eq("user_id", user.id);
      }

      const { data: rows, error: wErr } = await q;
      if (wErr) console.error(wErr);
      const mapped = (rows || []).map(r => ({
        id: r.id, user_id: r.user_id,
        userEmail: r.profiles?.email ?? null,
        userName: r.profiles?.username ?? null,
        date: r.date, kg: r.kg, fatPct: r.fat_pct ?? null, note: r.note
      }));
      setEntries(mapped);
      setBusy(false);
    })();
  }, [user, viewUserId, showMineOverlay]);

  // ---- Derived
  const sorted = useMemo(() => [...entries].sort((a, b) => a.date.localeCompare(b.date)), [entries]);
  const unit = prefs.unit || "kg";
  const toDisplay = (kg) => (unit === "kg" ? kg : kg * KGLB);
  const fromDisplay = (w) => (unit === "kg" ? w : w / KGLB);

  const labelForUser = (uid) => {
    if (!uid) return "User";
    if (uid === user?.id) return prefs.username?.trim() || user?.email || "Me";
    const peer = peersMeta.find(p => p.id === uid);
    return peer?.username?.trim() || peer?.email || uid.slice(0, 8);
  };

  const primarySeriesWeight = useMemo(() => {
    if (!viewUserId) return [];
    return sorted.filter(e => e.user_id === viewUserId)
      .map(e => ({ date: e.date, value: Number(toDisplay(e.kg).toFixed(2)) }));
  }, [sorted, viewUserId, unit]);

  const primarySeriesMA7 = useMemo(() => {
    if (!viewUserId) return [];
    const buf = [];
    const out = [];
    sorted.filter(e => e.user_id === viewUserId).forEach(e => {
      buf.push(e.kg); if (buf.length > 7) buf.shift();
      const avg = buf.reduce((s, x) => s + x, 0) / buf.length;
      out.push({ date: e.date, value: Number(toDisplay(avg).toFixed(2)) });
    });
    return out;
  }, [sorted, viewUserId, unit]);

  const overlaySeriesWeight = useMemo(() => {
    if (!showMineOverlay || !user || viewUserId === user.id) return [];
    return sorted.filter(e => e.user_id === user.id)
      .map(e => ({ date: e.date, value: Number(toDisplay(e.kg).toFixed(2)) }));
  }, [sorted, showMineOverlay, viewUserId, unit, user]);

  const primarySeriesFat = useMemo(() => {
    if (!viewUserId) return [];
    return sorted.filter(e => e.user_id === viewUserId)
      .map(e => ({ date: e.date, value: e.fatPct == null ? null : Number(e.fatPct.toFixed(2)) }));
  }, [sorted, viewUserId]);

  const overlaySeriesFat = useMemo(() => {
    if (!showMineOverlay || !user || viewUserId === user.id) return [];
    return sorted.filter(e => e.user_id === user.id)
      .map(e => ({ date: e.date, value: e.fatPct == null ? null : Number(e.fatPct.toFixed(2)) }));
  }, [sorted, showMineOverlay, viewUserId, user]);

  // Stats for the primary series
  const pSeries = sorted.filter(e => e.user_id === viewUserId);
  const latest = pSeries[pSeries.length - 1];
  const first = pSeries[0];
  const delta = latest && first ? toDisplay(latest.kg - first.kg) : null;
  const heightM = prefs.heightCm ? prefs.heightCm / 100 : null;
  const latestBMI = latest && heightM ? latest.kg / (heightM * heightM) : null;

  // ---- DB helpers
  const savePrefs = async (next) => {
    setPrefs(next);
    if (!supabase || !user) return;
    const payload = {
      id: user.id, email: user.email,
      unit: next.unit || "kg",
      height_cm: next.heightCm ?? null,
      goal_kg: next.goalKg ?? null,
      username: next.username?.trim() || null,
      updated_at: new Date().toISOString()
    };
    const { error } = await supabase.from("profiles").upsert(payload).eq("id", user.id);
    if (error) console.error(error);
  };

  const insertOrUpdateEntry = async (item) => {
    if (!supabase || !user) return alert("Please sign in");
    const payload = {
      id: item.id, user_id: user.id, date: item.date,
      kg: item.kg, fat_pct: item.fatPct, note: item.note
    };
    const { error } = await supabase.from("weights").upsert(payload).eq("id", item.id);
    if (error) { console.error(error); alert("Failed to save entry"); return; }
    setEntries(prev => {
      const i = prev.findIndex(x => x.id === item.id);
      const row = { ...item, user_id: user.id, userEmail: user.email || null, userName: prefs.username || null };
      if (i >= 0) { const c = [...prev]; c[i] = row; return c; }
      return [...prev, row].sort((a, b) => a.date.localeCompare(b.date));
    });
  };

  const deleteEntry = async (id) => {
    if (!supabase || !user) return;
    const { error } = await supabase.from("weights").delete().eq("id", id).eq("user_id", user.id);
    if (error) { console.error(error); alert("Failed to delete"); return; }
    setEntries(prev => prev.filter(e => e.id !== id));
  };

  // ---- Form handlers
  const resetForm = () => setForm({ id: null, date: toISODate(), weight: "", fat: "", note: "" });
  const onSubmit = async (e) => {
    e.preventDefault();
    const w = parseNum(form.weight);
    if (w === null) return alert("Enter a valid number for weight");
    const kg = Number(fromDisplay(w).toFixed(3));
    const fatNum = parseNum(form.fat);
    const fatPct = fatNum === null ? null : Number(fatNum.toFixed(2));
    const item = {
      id: form.id ?? crypto.randomUUID(),
      date: form.date, kg, fatPct, note: form.note?.trim() || ""
    };
    await insertOrUpdateEntry(item);
    resetForm();
  };
  const onEdit = (it) => {
    setForm({
      id: it.id, date: it.date, weight: String(toDisplay(it.kg)),
      fat: it.fatPct != null ? String(it.fatPct) : "", note: it.note || ""
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };
  const onDelete = async (id) => { if (!confirm("Delete this entry?")) return; await deleteEntry(id); };
  const clearAll = async () => {
    if (!confirm("This will remove ALL entries for you.")) return;
    if (!supabase || !user) return;
    const { error } = await supabase.from("weights").delete().eq("user_id", user.id);
    if (error) { console.error(error); alert("Failed to clear"); return; }
    setEntries(prev => prev.filter(e => e.user_id !== user.id));
  };

  // ---- CSV
  const exportCSV = () => {
    const header = "date,weight_kg,fat_pct,note\n";
    const rows = sorted
      .filter(e => e.user_id === user?.id) // export my own
      .map(e => `${e.date},${e.kg},${e.fatPct == null ? "" : e.fatPct},${e.note?.replace(/\n/g, " ") || ""}`)
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a"); a.href = url; a.download = "weight-data.csv"; a.click();
    URL.revokeObjectURL(url);
  };
  const importCSV = async (file) => {
    if (!user) return alert("Please sign in");
    const text = await file.text();
    const lines = text.split(/\r?\n/).filter(Boolean);
    const batch = [];
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i];
      if (i === 0 && /^date,/.test(line.toLowerCase())) continue;
      const [date, kgStr, fatStr, ...noteParts] = line.split(",");
      const kg = parseFloat(kgStr);
      const fatPct = fatStr === "" || fatStr == null ? null : parseFloat(fatStr);
      if (!date || isNaN(kg)) continue;
      batch.push({
        id: crypto.randomUUID(), user_id: user.id, date, kg,
        fat_pct: isNaN(fatPct) ? null : fatPct, note: noteParts.join(",").trim()
      });
    }
    if (!batch.length) return alert("No valid rows found");
    const { error } = await supabase.from("weights").insert(batch);
    if (error) { console.error(error); alert("Import failed"); return; }
    setEntries(prev => {
      const mapped = batch.map(({ user_id, fat_pct, ...r }) => ({ ...r, user_id, fatPct: fat_pct ?? null, userEmail: user.email || null, userName: prefs.username || null }));
      return [...prev, ...mapped].sort((a, b) => a.date.localeCompare(b.date));
    });
  };

  // ---- Auth (password)
  const signUp = async (email, password) => {
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) alert(error.message);
    else alert("Account created. If email confirmation is enabled, confirm then sign in.");
  };
  const signIn = async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) alert(error.message);
  };
  const signOut = async () => { await supabase.auth.signOut(); };

  // ---- UI (signed out)
  if (!user) return <PasswordAuth onSignIn={signIn} onSignUp={signUp} />;

  // Multi-user rows?
  const visibleUserIds = Array.from(new Set(sorted.map(e => e.user_id)));
  const multiUser = visibleUserIds.length > 1;

  // ---- UI (signed in)
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-10 backdrop-blur bg-white/70 border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 py-3 flex flex-col items-center gap-3">
          {/* First line: Title */}
          <motion.div
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            className="text-xl sm:text-2xl font-bold"
          >
            Weight Tracker
          </motion.div>

          {/* Second line: Actions (centered) */}
          <div className="flex flex-wrap items-center justify-center gap-2">
            <UserViewSelector
              meId={user?.id}
              meLabel={prefs.username?.trim() || user?.email || "Me"}
              peers={peersMeta}
              viewUserId={viewUserId}
              setViewUserId={(id) => {
                setViewUserId(id);
                if (id === user?.id) setShowMineOverlay(false);
              }}
              onOpenConnections={() => setShowConn(true)}
            />

            <button
              onClick={signOut}
              className="px-2 py-1 md:px-3 md:py-1.5 rounded-xl border hover:bg-slate-100 flex items-center gap-1 md:gap-2"
            >
              <LogOut size={16} />
              <span className="hidden sm:inline">Sign out</span>
            </button>
          </div>
        </div>
      </header>


      <main className="max-w-5xl mx-auto px-4 py-6 grid gap-6">
        {/* Preferences */}
        <section className="grid md:grid-cols-3 gap-4">
          <div className="p-4 bg-white rounded-2xl shadow-sm border">
            <div className="flex items-center gap-2 mb-3 font-semibold"><Ruler size={18} />Your Details</div>
            <div className="grid gap-3">
              <Row label="Username">
                <input
                  type="text"
                  maxLength={40}
                  className="w-full min-w-0 px-3 py-2 rounded-xl border"
                  value={prefs.username ?? ""}
                  onChange={(e) => savePrefs({ ...prefs, username: e.target.value })}
                  placeholder="e.g., ryan_lam"
                />
              </Row>
              <Row label="Unit">
                <select className="w-full min-w-0 px-3 py-2 rounded-xl border" value={prefs.unit}
                  onChange={e => savePrefs({ ...prefs, unit: e.target.value })}>
                  <option value="kg">kg</option>
                  <option value="lb">lb</option>
                </select>
              </Row>
              <Row label="Height (cm)">
                <input type="number" min={50} max={260} className="w-full min-w-0 px-3 py-2 rounded-xl border"
                  value={prefs.heightCm ?? ""} onChange={e => savePrefs({ ...prefs, heightCm: parseNum(e.target.value) })}
                  placeholder="e.g., 178" />
              </Row>
              <Row label={`Goal (${prefs.unit})`}>
                <input type="number" step="0.1" className="w-full min-w-0 px-3 py-2 rounded-xl border"
                  value={prefs.goalKg === null ? "" : (prefs.unit === "kg" ? prefs.goalKg : Number((prefs.goalKg * KGLB).toFixed(2)))}
                  onChange={e => {
                    const v = parseNum(e.target.value);
                    const next = { ...prefs, goalKg: v === null ? null : Number(fromDisplay(v).toFixed(3)) };
                    savePrefs(next);
                  }}
                  placeholder={`e.g., ${prefs.unit === "kg" ? 70 : 155}`} />
              </Row>
            </div>
          </div>

          {/* Quick Stats for current view */}
          <div className="p-4 bg-white rounded-2xl shadow-sm border">
            <div className="flex items-center gap-2 mb-3 font-semibold"><Target size={18} />Quick Stats</div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <Card label={`Latest — ${labelForUser(viewUserId)}`} value={latest ? `${toDisplay(latest.kg).toFixed(1)} ${unit}` : "-"} sub={latest ? formatDate(latest.date) : ""} />
              <Card label="Change" value={delta !== null ? `${delta > 0 ? "+" : ""}${delta.toFixed(1)} ${unit}` : "-"} sub="from first entry in view" valueClass={delta !== null && delta < 0 ? "text-emerald-600" : "text-rose-600"} />
              <Card label="BMI (latest)" value={latestBMI ? latestBMI.toFixed(1) : "-"} sub="Height is required for BMI" span2 />
            </div>
          </div>

          {/* Tips */}
          <div className="p-4 bg-white rounded-2xl shadow-sm border">
            <div className="flex items-center gap-2 mb-3 font-semibold"><Calendar size={18} />Tips</div>
            <ul className="list-disc ml-5 text-sm space-y-1 text-slate-600">
              <li>Use Connections to share with approved people only.</li>
              <li>Sessions persist so you will not log in every time.</li>
              <li>Weights are stored in kg internally for accuracy.</li>
            </ul>
          </div>
        </section>

        {/* Weight Chart */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <div className="flex items-center gap-2 mb-2 font-semibold">Progress</div>
          <div className="flex items-center gap-3 text-sm text-slate-600 mb-2">
            {viewUserId !== user?.id && (
              <>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-slate-900"
                    checked={showMineOverlay}
                    onChange={(e) => setShowMineOverlay(e.target.checked)}
                  />
                  <span>Also show my data</span>
                </label>
                <span className="text-slate-400">Viewing: {labelForUser(viewUserId)}</span>
              </>
            )}
          </div>
          <div className="h-72">
            {busy ? (
              <div className="h-full grid place-items-center text-slate-500">Loading…</div>
            ) : primarySeriesWeight.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={primarySeriesWeight} margin={{ top: 10, right: 20, bottom: 10, left: 64 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickFormatter={(v) => new Date(v + "T00:00:00").toLocaleDateString()} />
                  <YAxis width={64} tickMargin={8} unit={` ${unit}`} domain={["dataMin - 1", "dataMax + 1"]}
                    tickFormatter={(v) => Number(v).toFixed(1)} />
                  <Tooltip
                    labelFormatter={(label) =>
                      `Date: ${new Date(label + "T00:00:00").toLocaleDateString()}`
                    }
                    formatter={(value, name, entry) => {
                      // name = series label (from <Line name="..." />)
                      // value = numeric y value
                      const unitText = name.includes("Weight") ? unit : name.includes("Body Fat") ? "%" : "";
                      return [`${value.toFixed(1)} ${unitText}`, name];
                    }}
                  />
                  {/* Primary user */}
                  <Line type="monotone" dataKey="value" stroke="#2563eb" strokeWidth={2} dot={false} name={`Weight — ${labelForUser(viewUserId)}`} />

                  {/* Optional overlay: my own data */}
                  {overlaySeriesWeight.length > 0 && (
                    <Line type="monotone" data={overlaySeriesWeight} dataKey="value" stroke="#dc2626" strokeWidth={2} dot={false} name="Weight — Me" />
                  )}

                  {prefs.goalKg !== null && (
                    <ReferenceLine
                      y={Number(toDisplay(prefs.goalKg).toFixed(2))}
                      stroke="#10b981"
                      label={{ value: `Goal ${toDisplay(prefs.goalKg).toFixed(1)} ${unit}`, position: "insideTopRight", fill: "#0f766e" }}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full grid place-items-center text-slate-500">No data yet.</div>
            )}
          </div>
        </section>

        {/* Body Fat Chart */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <div className="flex items-center gap-2 mb-2 font-semibold">Body Fat %</div>
          <div className="flex items-center gap-3 text-sm text-slate-600 mb-2">
            {viewUserId !== user?.id && (
              <>
                <label className="inline-flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    className="accent-slate-900"
                    checked={showMineOverlay}
                    onChange={(e) => setShowMineOverlay(e.target.checked)}
                  />
                  <span>Also show my data</span>
                </label>
                <span className="text-slate-400">Viewing: {labelForUser(viewUserId)}</span>
              </>
            )}
          </div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={primarySeriesFat.map(d => ({ ...d, value: d.value ?? null }))} margin={{ top: 10, right: 20, bottom: 10, left: 64 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tickFormatter={(v) => new Date(v + "T00:00:00").toLocaleDateString()} />
                <YAxis width={64} tickMargin={8} unit=" %" domain={["dataMin - 1", "dataMax + 1"]}
                  tickFormatter={(v) => (v == null ? "" : Number(v).toFixed(1))} />
                <Tooltip
                  labelFormatter={(label) =>
                    `Date: ${new Date(label + "T00:00:00").toLocaleDateString()}`
                  }
                  formatter={(value, name) => {
                    if (value == null) return ["–", name];
                    return [`${Number(value).toFixed(1)} ${unit}`, name];
                  }}
                />
                {/* Primary */}
                <Line type="monotone" dataKey="value" strokeWidth={2} dot={false} name={`Body Fat — ${labelForUser(viewUserId)}`} connectNulls={false} />

                {/* Overlay (me) */}
                {overlaySeriesFat.length > 0 && (
                  <Line type="monotone" data={overlaySeriesFat} dataKey="value" strokeWidth={2} dot={false} name={`Body Fat — Me`} connectNulls={false} />
                )}
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Entry Form */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <form onSubmit={onSubmit} className="grid md:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-sm mb-1">Date</label>
              <input type="date" className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.date} onChange={(e) => setForm(f => ({ ...f, date: e.target.value }))} required />
            </div>
            <div>
              <label className="block text-sm mb-1">Weight ({unit})</label>
              <input type="number" step="0.1" className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.weight} onChange={(e) => setForm(f => ({ ...f, weight: e.target.value }))} placeholder={`e.g., ${unit === "kg" ? 75 : 165.3}`} required />
            </div>
            <div>
              <label className="block text-sm mb-1">Body fat (%)</label>
              <input type="number" step="0.1" className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.fat} onChange={(e) => setForm(f => ({ ...f, fat: e.target.value }))} placeholder="e.g., 18.5" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm mb-1">Note (optional)</label>
              <input type="text" className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.note} onChange={(e) => setForm(f => ({ ...f, note: e.target.value }))} placeholder="e.g., Morning fasted, after run" />
            </div>
            <div className="md:col-span-5 flex items-center gap-2">
              <button className="px-4 py-2 rounded-2xl bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-2">
                <Save size={16} />{form.id ? "Update Entry" : "Save Entry"}
              </button>
              {form.id && (
                <button type="button" onClick={() => resetForm()}
                  className="px-3 py-2 rounded-2xl border hover:bg-slate-100 flex items-center gap-2">
                  <RefreshCcw size={16} />Cancel Edit
                </button>
              )}
              <button type="button" onClick={clearAll}
                className="ml-auto px-3 py-2 rounded-2xl border text-rose-600 hover:bg-rose-50 flex items-center gap-2">
                <Trash2 size={16} />Clear All
              </button>
            </div>
          </form>
        </section>

        {/* Table */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <div className="flex items-center justify-between mb-3">
            <div className="font-semibold">Entries</div>
          </div>
          <div
            className={`overflow-x-auto ${sorted.length > 10 ? "max-h-96 overflow-y-auto" : ""
              }`}
          >
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500">
                  {multiUser && <th className="py-2">User</th>}
                  <th className="py-2">Date</th>
                  <th className="py-2">Weight ({unit})</th>
                  <th className="py-2">Body fat (%)</th>
                  <th className="py-2">Note</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sorted.length ? sorted.map(it => (
                  <tr key={it.id} className="border-t">
                    {multiUser && <td className="py-2 text-slate-600">{(it.userName?.trim() || it.userEmail || it.user_id.slice(0, 8))}</td>}
                    <td className="py-2">{formatDate(it.date)}</td>
                    <td className="py-2 font-medium">{toDisplay(it.kg).toFixed(1)}</td>
                    <td className="py-2">{it.fatPct != null ? Number(it.fatPct).toFixed(1) : "—"}</td>
                    <td className="py-2 text-slate-600">{it.note}</td>
                    <td className="py-2">
                      <div className="flex justify-end gap-2">
                        {it.user_id === user.id && (
                          <>
                            <button onClick={() => onEdit(it)} className="px-2 py-1 rounded-lg border hover:bg-slate-100 flex items-center gap-1"><Pencil size={14} />Edit</button>
                            <button onClick={() => onDelete(it.id)} className="px-2 py-1 rounded-lg border hover:bg-rose-50 text-rose-600 flex items-center gap-1"><Trash2 size={14} />Delete</button>
                          </>
                        )}
                      </div>
                    </td>
                  </tr>
                )) : (
                  <tr><td colSpan={multiUser ? 6 : 5} className="py-6 text-center text-slate-500">No entries yet.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="py-6 text-center text-xs text-slate-500">
          Signed in as {prefs.username?.trim() || user?.email}. Sessions persist. Sign out to end.
        </footer>
      </main>

      {/* Connections modal */}
      {showConn && (
        <ConnectionsModal
          supabase={supabase}
          user={user}
          onClose={() => setShowConn(false)}
          onPeersChange={(ids) => setPeerIds(ids)}
        />
      )}
    </div>
  );
}

// ===== Small Components ======================================================
function EnvMissing() {
  return (
    <div className="min-h-screen bg-slate-50 grid place-items-center p-6">
      <div className="w-full max-w-lg p-6 bg-white border rounded-2xl shadow-sm">
        <div className="flex items-center gap-2 text-xl font-semibold mb-3">
          <AlertTriangle size={18} className="text-amber-600" /> Environment not set
        </div>
        <ol className="list-decimal ml-5 space-y-2 text-sm text-slate-700">
          <li>Create <code>.env</code> with <code>VITE_SUPABASE_URL</code> and <code>VITE_SUPABASE_ANON_KEY</code>.</li>
          <li>Restart dev server: <code>Ctrl+C</code> then <code>npm run dev</code>.</li>
        </ol>
      </div>
    </div>
  );
}
function Row({ label, children }) {
  return (
    <div className="grid grid-cols-1 sm:grid-cols-[8rem,minmax(0,1fr)] items-center gap-2">
      <label className="text-sm">{label}</label>
      {children}
    </div>
  );
}
function Card({ label, value, sub, span2, valueClass }) {
  return (
    <div className={`p-3 rounded-xl bg-slate-50 border ${span2 ? "col-span-2" : ""}`}>
      <div className="text-slate-500">{label}</div>
      <div className={`text-xl font-semibold ${valueClass || ""}`}>{value}</div>
      <div className="text-slate-500">{sub}</div>
    </div>
  );
}
function UserViewSelector({ meId, meLabel, peers, viewUserId, setViewUserId, onOpenConnections }) {
  return (
    <div className="flex items-center gap-2 min-w-0">
      <label className="px-2 py-1 md:px-3 md:py-1.5 rounded-xl border hover:bg-slate-100 flex items-center gap-1 md:gap-2 cursor-pointer">
        <Eye size={16} />
        <span className="hidden sm:inline">View:</span>
        <select
          className="bg-transparent outline-none max-w-[45vw] sm:max-w-none truncate"
          value={viewUserId || meId}
          onChange={(e) => setViewUserId(e.target.value)}
        >
          <option value={meId}>Me ({meLabel})</option>
          {peers.map(p => {
            const label = p.username?.trim() || p.email || p.id.slice(0, 8);
            return <option key={p.id} value={p.id}>{label}</option>;
          })}
        </select>
      </label>
      <button
        onClick={onOpenConnections}
        className="px-2 py-1 md:px-3 md:py-1.5 rounded-xl border hover:bg-slate-100 flex items-center gap-1 md:gap-2"
      >
        <Link2 size={16} />
        <span className="hidden sm:inline">Manage</span>
      </button>
    </div>
  );
}
function PasswordAuth({ onSignIn, onSignUp }) {
  const [email, setEmail] = useState(""); const [password, setPassword] = useState("");
  return (
    <div className="min-h-screen bg-slate-50 grid place-items-center p-6">
      <div className="w-full max-w-md p-6 bg-white border rounded-2xl shadow-sm">
        <div className="flex items-center gap-2 mb-4 text-xl font-semibold"><UserIcon size={18} /> Sign in</div>
        <form onSubmit={(e) => { e.preventDefault(); onSignIn(email, password); }} className="grid gap-3">
          <label className="text-sm">Email</label>
          <input type="email" required className="px-3 py-2 rounded-xl border" value={email} onChange={(e) => setEmail(e.target.value)} placeholder="you@example.com" />
          <label className="text-sm">Password</label>
          <input type="password" required className="px-3 py-2 rounded-xl border" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="••••••••" />
          <div className="flex gap-2">
            <button type="submit" className="px-4 py-2 rounded-2xl bg-slate-900 text-white hover:bg-slate-800">Sign in</button>
            <button type="button" onClick={() => onSignUp(email, password)} className="px-4 py-2 rounded-2xl border hover:bg-slate-100">Create account</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ===== Connections Modal (with usernames) ===================================
function ConnectionsModal({ supabase, user, onClose, onPeersChange }) {
  const [info, setInfo] = useState("");
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState("");
  const [outgoing, setOutgoing] = useState([]); // my pending requests
  const [accepted, setAccepted] = useState([]); // accepted involving me
  const [profileMap, setProfileMap] = useState({}); // { userId: {username,email} }

  const fillProfiles = async (ids) => {
    if (!ids.length) { setProfileMap({}); return; }
    const { data } = await supabase.from("profiles").select("id,username,email").in("id", ids);
    const map = {};
    (data || []).forEach(p => { map[p.id] = { username: p.username, email: p.email }; });
    setProfileMap(map);
  };

  const refresh = async () => {
    // my pending
    const { data: out } = await supabase
      .from("connections")
      .select("id,requester_id,accepter_id,status,code,created_at")
      .eq("status", "pending").eq("requester_id", user.id);
    setOutgoing(out || []);

    // accepted involving me
    const { data: acc } = await supabase
      .from("connections")
      .select("id,requester_id,accepter_id,status,code,created_at")
      .eq("status", "accepted")
      .or(`requester_id.eq.${user.id},accepter_id.eq.${user.id}`);
    setAccepted(acc || []);

    // push peer ids
    const peers = new Set();
    (acc || []).forEach(r => {
      if (r.requester_id === user.id) peers.add(r.accepter_id);
      if (r.accepter_id === user.id) peers.add(r.requester_id);
    });
    const ids = [...peers].filter(Boolean);
    onPeersChange(ids);
    await fillProfiles(ids);
  };

  useEffect(() => { refresh(); /* eslint-disable-next-line */ }, []);

  const genCode = () => Math.floor(100000 + Math.random() * 900000).toString();

  const createRequest = async () => {
    setBusy(true); setInfo("");
    const c = genCode();
    const { error } = await supabase.from("connections").insert({
      requester_id: user.id, status: "pending", code: c
    });
    if (error) setInfo(error.message);
    else setInfo(`Share this code to connect: ${c}`);
    setBusy(false);
    await refresh();
  };

  const acceptByCode = async () => {
    setInfo("");
    if (!/^[0-9]{6}$/.test(code)) return setInfo("Enter the 6-digit code");
    const { data, error } = await supabase.from("connections")
      .update({ accepter_id: user.id, status: "accepted" })
      .eq("code", code).eq("status", "pending").neq("requester_id", user.id)
      .select("id").limit(1);
    if (error) setInfo(error.message);
    else if (!data || data.length === 0) setInfo("Code not found or already used");
    else { setInfo("Connected!"); setCode(""); await refresh(); }
  };

  const cancelPending = async (id) => {
    const { error } = await supabase.from("connections")
      .delete().eq("id", id).eq("requester_id", user.id).eq("status", "pending");
    if (!error) await refresh();
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/40 grid place-items-center p-4">
      <div className="w-full max-w-xl sm:max-w-lg md:max-w-xl bg-white rounded-2xl border shadow p-4 grid gap-4">
        <div className="text-lg font-semibold flex items-center gap-2">
          <Link2 size={18} /> Connections
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div className="p-3 rounded-xl border">
            <div className="font-medium mb-2">Start a connection</div>
            <button disabled={busy} onClick={createRequest} className="w-full border px-3 py-2 rounded-lg">
              {busy ? "Creating…" : "Create Request (show code)"}
            </button>
            {!!info && <div className="mt-2 text-sm text-slate-600">{info}</div>}
            <div className="mt-3 text-xs text-slate-500">Anyone with the code can accept. Share it privately.</div>
          </div>

          <div className="p-3 rounded-xl border">
            <div className="font-medium mb-2">Accept a request</div>
            <div className="flex items-center gap-2 w-full">
              <input
                className="flex-1 min-w-0 px-3 py-2 rounded-lg border"
                placeholder="6-digit code"
                value={code}
                onChange={(e) => setCode(e.target.value.replace(/[^0-9]/g, ''))}
              />
              <button onClick={acceptByCode} className="flex-none whitespace-nowrap border px-3 py-2 rounded-lg">
                Accept
              </button>
            </div>
          </div>
        </div>

        <div className="grid md:grid-cols-2 gap-4">
          <div className="p-3 rounded-xl border">
            <div className="font-medium mb-2">Your pending requests</div>
            <div className="grid gap-2">
              {outgoing.length ? outgoing.map(r => (
                <div key={r.id} className="p-2 rounded-lg border flex items-center justify-between">
                  <span className="text-sm">Code: <strong>{r.code}</strong></span>
                  <button className="text-sm border px-2 py-1 rounded-lg" onClick={() => cancelPending(r.id)}>Cancel</button>
                </div>
              )) : <div className="text-sm text-slate-500">None</div>}
            </div>
          </div>

          <div className="p-3 rounded-xl border">
            <div className="font-medium mb-2">Accepted</div>
            <div className="grid gap-2">
              {accepted.length ? accepted.map(r => {
                const otherId = r.requester_id === user.id ? r.accepter_id : r.requester_id;
                const prof = profileMap[otherId] || {};
                const label = (prof.username?.trim() || prof.email || (otherId ? otherId.slice(0, 8) : "—"));
                return (
                  <div key={r.id} className="p-2 rounded-lg border text-sm">
                    Connected with: <span className="font-medium">{label}</span>
                  </div>
                );
              }) : <div className="text-sm text-slate-500">None yet</div>}
            </div>
          </div>
        </div>

        <div className="flex justify-end gap-2">
          <button onClick={onClose} className="border px-3 py-2 rounded-lg">Close</button>
        </div>
      </div>
    </div>
  );
}
