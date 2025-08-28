import React, { useEffect, useMemo, useState } from "react";
import { LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, ReferenceLine } from "recharts";
import { motion } from "framer-motion";
import { Save, Upload, Download, Trash2, Pencil, Target, Ruler, Calendar, RefreshCcw, LogOut, User, AlertTriangle, Eye } from "lucide-react";
import { createClient } from "@supabase/supabase-js";

/**
 * MULTI-USER + DATABASE (Supabase) — PASSWORD AUTH (no magic link)
 * ----------------------------------------------------------------------------
 * Env vars (Vercel + local .env):
 *   - VITE_SUPABASE_URL
 *   - VITE_SUPABASE_ANON_KEY
 *
 * Supabase → Auth:
 *   - Enable **Email (password)** provider.
 *
 * One-time DB:
 *   alter table weights add column if not exists fat_pct numeric;
 * ----------------------------------------------------------------------------
 */

// ===== Env + Supabase client =================================================
const SB_URL = (import.meta.env.VITE_SUPABASE_URL || "").replace(/^\uFEFF/, "").trim();
const SB_KEY = (import.meta.env.VITE_SUPABASE_ANON_KEY || "").trim();
const hasEnv = Boolean(SB_URL && SB_KEY);
let supabase = null;
if (hasEnv) {
  supabase = createClient(SB_URL, SB_KEY, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storage: localStorage, // explicit to help iOS PWA
    },
  });
}

function EnvMissing() {
  return (
    <div className="min-h-screen bg-slate-50 grid place-items-center p-6">
      <div className="w-full max-w-lg p-6 bg-white border rounded-2xl shadow-sm">
        <div className="flex items-center gap-2 text-xl font-semibold mb-3">
          <AlertTriangle size={18} className="text-amber-600" /> Environment not set
        </div>
        <ol className="list-decimal ml-5 space-y-2 text-sm text-slate-700">
          <li>
            Create a file named <code>.env</code> in the project root (next to <code>package.json</code>).
          </li>
          <li>
            Paste these two lines (no quotes):
            <pre className="mt-2 p-2 bg-slate-50 border rounded">
              VITE_SUPABASE_URL=YOUR_URL
              VITE_SUPABASE_ANON_KEY=YOUR_ANON_KEY
            </pre>
          </li>
          <li>
            Stop and restart the dev server (<code>Ctrl+C</code> then <code>npm run dev</code>).
          </li>
        </ol>
        <p className="mt-3 text-xs text-slate-500">
          Vite only loads <code>.env</code> at startup. On Windows, ensure it’s <strong>.env</strong>, not <em>.env.txt</em>.
        </p>
      </div>
    </div>
  );
}

// ===== Helpers ===============================================================
const KGLB = 2.2046226218; // kg → lb
const toISODate = (d = new Date()) =>
  new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
const parseNum = (v) => (v === "" || v === null || isNaN(Number(v)) ? null : Number(v));
const formatDate = (iso) => new Date(iso + "T00:00:00").toLocaleDateString();

// ===== Main App ==============================================================
export default function WeightTrackerApp() {
  if (!hasEnv) return <EnvMissing />;

  // Auth
  const [session, setSession] = useState(null);
  const user = session?.user ?? null;

  // Data
  const [entries, setEntries] = useState([]); // {id,user_id,userEmail?,date,kg,fatPct?,note}
  const [prefs, setPrefs] = useState({ unit: "kg", heightCm: null, goalKg: null });
  const [busy, setBusy] = useState(false);
  const [scope, setScope] = useState("me"); // 'me' | 'all'

  // Form
  const [form, setForm] = useState({ id: null, date: toISODate(), weight: "", fat: "", note: "" });

  // --- Auth lifecycle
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

  // --- Load profile + entries
  useEffect(() => {
    if (!supabase || !user) {
      setEntries([]);
      setPrefs({ unit: "kg", heightCm: null, goalKg: null });
      return;
    }
    (async () => {
      setBusy(true);

      // Profile upsert/backfill
      const { data: prof, error: pErr } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", user.id)
        .maybeSingle();
      if (pErr && pErr.code !== "PGRST116") console.error(pErr);
      if (!prof) {
        await supabase.from("profiles").insert({ id: user.id, email: user.email, unit: "kg" });
        setPrefs({ unit: "kg", heightCm: null, goalKg: null });
      } else {
        if (!prof.email && user.email)
          await supabase.from("profiles").update({ email: user.email }).eq("id", user.id);
        setPrefs({
          unit: prof.unit || "kg",
          heightCm: prof.height_cm ?? null,
          goalKg: prof.goal_kg ?? null,
        });
      }

      // Entries (scope-aware)
      let query = supabase
        .from("weights")
        .select("id, user_id, date, kg, fat_pct, note, profiles:profiles(email)")
        .order("date", { ascending: true });
      if (scope === "me") query = query.eq("user_id", user.id);
      const { data: rows, error: eErr } = await query;
      if (eErr) console.error(eErr);
      const mapped =
        rows?.map((r) => ({
          id: r.id,
          user_id: r.user_id,
          userEmail: r.profiles?.email ?? null,
          date: r.date,
          kg: r.kg,
          fatPct: r.fat_pct ?? null,
          note: r.note,
        })) ?? [];
      setEntries(mapped);
      setBusy(false);
    })();
  }, [user, scope]);

  // --- Derived
  const sorted = useMemo(() => [...entries].sort((a, b) => a.date.localeCompare(b.date)), [entries]);
  const unit = prefs.unit || "kg";
  const toDisplay = (kg) => (unit === "kg" ? kg : kg * KGLB);
  const fromDisplay = (w) => (unit === "kg" ? w : w / KGLB);

  const weightData = useMemo(
    () => sorted.map((e) => ({ date: e.date, value: Number(toDisplay(e.kg).toFixed(2)) })),
    [sorted, unit]
  );

  const weightMA7 = useMemo(() => {
    const out = [];
    const buf = [];
    sorted.forEach((e) => {
      buf.push(e.kg);
      if (buf.length > 7) buf.shift();
      const avg = buf.reduce((s, x) => s + x, 0) / buf.length;
      out.push({ date: e.date, value: Number(toDisplay(avg).toFixed(2)) });
    });
    return out;
  }, [sorted, unit]);

  const fatData = useMemo(
    () =>
      sorted.map((e) => ({
        date: e.date,
        value: e.fatPct == null ? null : Number(e.fatPct.toFixed(2)),
      })),
    [sorted]
  );

  const fatMA7 = useMemo(() => {
    const out = [];
    const buf = [];
    sorted.forEach((e) => {
      if (e.fatPct == null) {
        out.push({ date: e.date, value: null });
        return;
      }
      buf.push(e.fatPct);
      if (buf.length > 7) buf.shift();
      const avg = buf.reduce((s, x) => s + x, 0) / buf.length;
      out.push({ date: e.date, value: Number(avg.toFixed(2)) });
    });
    return out;
  }, [sorted]);

  // Stats (for current scope)
  const latest = sorted[sorted.length - 1];
  const first = sorted[0];
  const delta = latest && first ? toDisplay(latest.kg - first.kg) : null;
  const heightM = prefs.heightCm ? prefs.heightCm / 100 : null;
  const latestBMI = latest && heightM ? latest.kg / (heightM * heightM) : null;

  // --- DB save helpers
  const savePrefs = async (next) => {
    setPrefs(next);
    if (!supabase || !user) return;
    const payload = {
      id: user.id,
      email: user.email,
      unit: next.unit || "kg",
      height_cm: next.heightCm ?? null,
      goal_kg: next.goalKg ?? null,
      updated_at: new Date().toISOString(),
    };
    const { error } = await supabase.from("profiles").upsert(payload).eq("id", user.id);
    if (error) console.error(error);
  };

  const insertOrUpdateEntry = async (item) => {
    if (!supabase || !user) return alert("Please sign in");
    const payload = {
      id: item.id,
      user_id: user.id,
      date: item.date,
      kg: item.kg,
      fat_pct: item.fatPct,
      note: item.note,
    };
    const { error } = await supabase.from("weights").upsert(payload).eq("id", item.id);
    if (error) {
      console.error(error);
      alert("Failed to save entry");
      return;
    }
    setEntries((prev) => {
      const i = prev.findIndex((x) => x.id === item.id);
      const toRow = { ...item, user_id: user.id, userEmail: user.email || null };
      if (i >= 0) {
        const clone = [...prev];
        clone[i] = toRow;
        return clone;
      }
      return [...prev, toRow].sort((a, b) => a.date.localeCompare(b.date));
    });
  };

  const deleteEntry = async (id) => {
    if (!supabase || !user) return;
    const { error } = await supabase.from("weights").delete().eq("id", id).eq("user_id", user.id);
    if (error) {
      console.error(error);
      alert("Failed to delete");
      return;
    }
    setEntries((prev) => prev.filter((e) => e.id !== id));
  };

  // --- Form handlers
  const resetForm = () => setForm({ id: null, date: toISODate(), weight: "", fat: "", note: "" });

  const onSubmit = async (e) => {
    e.preventDefault();
    const w = parseNum(form.weight);
    if (w === null) return alert("Please enter a valid number for weight");
    const kg = Number(fromDisplay(w).toFixed(3));
    const fatNum = parseNum(form.fat);
    const fatPct = fatNum === null ? null : Number(fatNum.toFixed(2));
    const item = {
      id: form.id ?? crypto.randomUUID(),
      date: form.date,
      kg,
      fatPct,
      note: form.note?.trim() || "",
    };
    await insertOrUpdateEntry(item);
    resetForm();
  };

  const onEdit = (it) => {
    setForm({
      id: it.id,
      date: it.date,
      weight: String(toDisplay(it.kg)),
      fat: it.fatPct != null ? String(it.fatPct) : "",
      note: it.note || "",
    });
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const onDelete = async (id) => {
    if (!confirm("Delete this entry?")) return;
    await deleteEntry(id);
  };

  const clearAll = async () => {
    if (!confirm("This will remove ALL entries for you.")) return;
    if (!supabase || !user) return;
    const { error } = await supabase.from("weights").delete().eq("user_id", user.id);
    if (error) {
      console.error(error);
      alert("Failed to clear");
      return;
    }
    setEntries((prev) => prev.filter((e) => e.user_id !== user.id));
  };

  // ---------- CSV Export/Import ----------
  const exportCSV = () => {
    const header = "date,weight_kg,fat_pct,note\n";
    const rows = sorted
      .map(
        (e) =>
          `${e.date},${e.kg},${e.fatPct == null ? "" : e.fatPct},${e.note?.replace(/\n/g, " ") || ""
          }`
      )
      .join("\n");
    const blob = new Blob([header + rows], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = "weight-data.csv";
    a.click();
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
        id: crypto.randomUUID(),
        user_id: user.id,
        date,
        kg,
        fat_pct: isNaN(fatPct) ? null : fatPct,
        note: noteParts.join(",").trim(),
      });
    }
    if (!batch.length) return alert("No valid rows found");
    const { error } = await supabase.from("weights").insert(batch);
    if (error) {
      console.error(error);
      alert("Import failed");
      return;
    }
    // map back to local shape
    setEntries((prev) => {
      const mapped = batch.map(({ user_id, fat_pct, ...r }) => ({
        ...r,
        fatPct: fat_pct ?? null,
      }));
      return [...prev, ...mapped].sort((a, b) => a.date.localeCompare(b.date));
    });
  };

  // --- Auth helpers (password only)
  const signUpWithPassword = async (email, password) => {
    const { error } = await supabase.auth.signUp({ email, password });
    if (error) alert(error.message);
    else alert("Account created. If email confirmation is enabled, confirm then sign in.");
  };

  const signInWithPassword = async (email, password) => {
    const { error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) alert(error.message);
  };

  const signOut = async () => {
    await supabase.auth.signOut();
  };

  // --- UI (signed out)
  if (!user) {
    return (
      <div className="min-h-screen bg-slate-50 grid place-items-center p-6">
        <div className="w-full max-w-md p-6 bg-white border rounded-2xl shadow-sm">
          <div className="flex items-center gap-2 mb-4 text-xl font-semibold">
            <User size={18} /> Sign in
          </div>
          <PasswordAuth onSignIn={signInWithPassword} onSignUp={signUpWithPassword} />
          <p className="mt-4 text-xs text-slate-500">
            Sessions persist on this device. You won’t need to log in every time unless you sign out
            or clear site data.
          </p>
        </div>
      </div>
    );
  }

  // --- UI (signed in)
  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-10 backdrop-blur bg-white/70 border-b border-slate-200">
        <div className="max-w-5xl mx-auto px-4 py-3 flex items-center gap-3">
          <motion.div initial={{ opacity: 0, y: -8 }} animate={{ opacity: 1, y: 0 }} className="text-2xl font-bold">
            Weight Tracker
          </motion.div>
          <span className="ml-auto flex items-center gap-2">
            <ScopeSelector scope={scope} setScope={setScope} />
            <button
              onClick={exportCSV}
              className="px-3 py-1.5 rounded-xl border hover:bg-slate-100 flex items-center gap-2"
            >
              <Download size={16} />
              Export CSV
            </button>
            <label className="px-3 py-1.5 rounded-xl border hover:bg-slate-100 flex items-center gap-2 cursor-pointer">
              <Upload size={16} />
              Import CSV
              <input
                type="file"
                className="hidden"
                accept=".csv,text/csv"
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) importCSV(f);
                  e.target.value = "";
                }}
              />
            </label>
            <button
              onClick={signOut}
              className="px-3 py-1.5 rounded-xl border hover:bg-slate-100 flex items-center gap-2"
            >
              <LogOut size={16} />
              Sign out
            </button>
          </span>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 py-6 grid gap-6">
        {/* Preferences */}
        <section className="grid md:grid-cols-3 gap-4">
          <div className="p-4 bg-white rounded-2xl shadow-sm border">
            <div className="flex items-center gap-2 mb-3 font-semibold">
              <Ruler size={18} />
              Your Details
            </div>
            <div className="grid gap-3">
              <div className="grid grid-cols-1 sm:grid-cols-[8rem,minmax(0,1fr)] items-center gap-2">
                <label htmlFor="unit">Unit</label>
                <select
                  id="unit"
                  className="w-full min-w-0 px-3 py-2 rounded-xl border"
                  value={prefs.unit}
                  onChange={(e) => savePrefs({ ...prefs, unit: e.target.value })}
                >
                  <option value="kg">kg</option>
                  <option value="lb">lb</option>
                </select>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[8rem,minmax(0,1fr)] items-center gap-2">
                <label htmlFor="height">Height (cm)</label>
                <input
                  id="height"
                  className="w-full min-w-0 px-3 py-2 rounded-xl border"
                  type="number"
                  min={50}
                  max={260}
                  value={prefs.heightCm ?? ""}
                  onChange={(e) => savePrefs({ ...prefs, heightCm: parseNum(e.target.value) })}
                  placeholder="e.g., 178"
                />
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-[8rem,minmax(0,1fr)] items-center gap-2">
                <label htmlFor="goal">Goal ({unit})</label>
                <input
                  id="goal"
                  className="w-full min-w-0 px-3 py-2 rounded-xl border"
                  type="number"
                  step="0.1"
                  value={
                    prefs.goalKg === null ? "" : unit === "kg" ? prefs.goalKg : Number((prefs.goalKg * KGLB).toFixed(2))
                  }
                  onChange={(e) => {
                    const v = parseNum(e.target.value);
                    const next = {
                      ...prefs,
                      goalKg: v === null ? null : Number(fromDisplay(v).toFixed(3)),
                    };
                    savePrefs(next);
                  }}
                  placeholder={`e.g., ${unit === "kg" ? 70 : 155}`}
                />
              </div>
            </div>
          </div>

          {/* Quick Stats */}
          <div className="p-4 bg-white rounded-2xl shadow-sm border">
            <div className="flex items-center gap-2 mb-3 font-semibold">
              <Target size={18} />
              Quick Stats
            </div>
            <div className="grid grid-cols-2 gap-3 text-sm">
              <div className="p-3 rounded-xl bg-slate-50 border">
                <div className="text-slate-500">Latest</div>
                <div className="text-xl font-semibold">
                  {latest ? `${toDisplay(latest.kg).toFixed(1)} ${unit}` : "-"}
                </div>
                <div className="text-slate-500">{latest ? formatDate(latest.date) : ""}</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border">
                <div className="text-slate-500">Change</div>
                <div
                  className={`text-xl font-semibold ${delta !== null && delta < 0 ? "text-emerald-600" : "text-rose-600"
                    }`}
                >
                  {delta !== null ? `${delta > 0 ? "+" : ""}${delta.toFixed(1)} ${unit}` : "-"}
                </div>
                <div className="text-slate-500">from first entry (in current view)</div>
              </div>
              <div className="p-3 rounded-xl bg-slate-50 border col-span-2">
                <div className="text-slate-500">BMI (latest)</div>
                <div className="text-xl font-semibold">{latestBMI ? latestBMI.toFixed(1) : "-"}</div>
                <div className="text-slate-500">Height is required for BMI</div>
              </div>
            </div>
          </div>

          {/* Tips */}
          <div className="p-4 bg-white rounded-2xl shadow-sm border">
            <div className="flex items-center gap-2 mb-3 font-semibold">
              <Calendar size={18} />
              Tips
            </div>
            <ul className="list-disc ml-5 text-sm space-y-1 text-slate-600">
              <li>Toggle “View: Me / All users” in the header.</li>
              <li>Sessions persist — you won’t log in every time.</li>
              <li>All weights are stored internally in kg for accuracy.</li>
            </ul>
          </div>
        </section>

        {/* Weight Chart */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <div className="flex items-center gap-2 mb-3 font-semibold">Progress</div>
          <div className="h-72">
            {busy ? (
              <div className="h-full grid place-items-center text-slate-500">Loading…</div>
            ) : weightData.length ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={weightData} margin={{ top: 10, right: 20, bottom: 10, left: 64 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="date" tickFormatter={(v) => new Date(v + "T00:00:00").toLocaleDateString()} />
                  <YAxis
                    width={64}
                    tickMargin={8}
                    unit={` ${unit}`}
                    domain={["dataMin - 1", "dataMax + 1"]}
                    tickFormatter={(v) => Number(v).toFixed(1)}
                  />
                  <Tooltip
                    formatter={(v) => [`${v} ${unit}`, "Weight"]}
                    labelFormatter={(l) => formatDate(l)}
                  />
                  <Line type="monotone" dataKey="value" strokeWidth={2} dot={false} name="Weight" />
                  <Line
                    type="monotone"
                    data={weightMA7}
                    dataKey="value"
                    strokeWidth={2}
                    dot={false}
                    name="7-day avg"
                    strokeDasharray="5 5"
                  />
                  {prefs.goalKg !== null && (
                    <ReferenceLine
                      y={Number(toDisplay(prefs.goalKg).toFixed(2))}
                      stroke="#10b981"
                      strokeDasharray="6 6"
                      label={{
                        value: `Goal ${toDisplay(prefs.goalKg).toFixed(1)} ${unit}`,
                        position: "insideTopRight",
                        fill: "#0f766e",
                      }}
                    />
                  )}
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <div className="h-full grid place-items-center text-slate-500">
                No data yet — add your first entry below.
              </div>
            )}
          </div>
        </section>

        {/* Body Fat Chart */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <div className="flex items-center gap-2 mb-3 font-semibold">Body Fat %</div>
          <div className="h-72">
            <ResponsiveContainer width="100%" height="100%">
              <LineChart data={fatData} margin={{ top: 10, right: 20, bottom: 10, left: 64 }}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="date" tickFormatter={(v) => new Date(v + "T00:00:00").toLocaleDateString()} />
                <YAxis
                  width={64}
                  tickMargin={8}
                  unit=" %"
                  domain={["dataMin - 1", "dataMax + 1"]}
                  tickFormatter={(v) => (v == null ? "" : Number(v).toFixed(1))}
                />
                <Tooltip
                  formatter={(v) => (v == null ? ["–", "Body Fat"] : [`${v} %`, "Body Fat"])}
                  labelFormatter={(l) => formatDate(l)}
                />
                <Line type="monotone" dataKey="value" strokeWidth={2} dot={false} name="Body Fat" connectNulls={false} />
                <Line
                  type="monotone"
                  data={fatMA7}
                  dataKey="value"
                  strokeWidth={2}
                  dot={false}
                  name="7-day avg"
                  strokeDasharray="5 5"
                  connectNulls={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </div>
        </section>

        {/* Entry form */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <form onSubmit={onSubmit} className="grid md:grid-cols-5 gap-3 items-end">
            <div>
              <label className="block text-sm mb-1">Date</label>
              <input
                type="date"
                className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.date}
                onChange={(e) => setForm((f) => ({ ...f, date: e.target.value }))}
                required
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Weight ({unit})</label>
              <input
                type="number"
                step="0.1"
                className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.weight}
                onChange={(e) => setForm((f) => ({ ...f, weight: e.target.value }))}
                placeholder={`e.g., ${unit === "kg" ? 75 : 165.3}`}
                required
              />
            </div>
            <div>
              <label className="block text-sm mb-1">Body fat (%)</label>
              <input
                type="number"
                step="0.1"
                className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.fat}
                onChange={(e) => setForm((f) => ({ ...f, fat: e.target.value }))}
                placeholder="e.g., 18.5"
              />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm mb-1">Note (optional)</label>
              <input
                type="text"
                className="w-full min-w-0 px-3 py-2 rounded-xl border"
                value={form.note}
                onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))}
                placeholder="e.g., Morning fasted, after run"
              />
            </div>
            <div className="md:col-span-5 flex items-center gap-2">
              <button className="px-4 py-2 rounded-2xl bg-slate-900 text-white hover:bg-slate-800 flex items-center gap-2">
                <Save size={16} />
                {form.id ? "Update Entry" : "Save Entry"}
              </button>
              {form.id && (
                <button
                  type="button"
                  onClick={() => setForm({ id: null, date: toISODate(), weight: "", fat: "", note: "" })}
                  className="px-3 py-2 rounded-2xl border hover:bg-slate-100 flex items-center gap-2"
                >
                  <RefreshCcw size={16} />
                  Cancel Edit
                </button>
              )}
            </div>
          </form>
        </section>

        {/* Table */}
        <section className="p-4 bg-white rounded-2xl shadow-sm border">
          <div className="flex items-center justify-between mb-3">
            <div className="font-semibold">
              Entries {scope === "all" && <span className="text-slate-400">(all users)</span>}
            </div>
            {entries.length > 0 && scope === "me" && (
              <button
                onClick={clearAll}
                className="px-3 py-1.5 rounded-xl border text-rose-600 hover:bg-rose-50 flex items-center gap-2"
              >
                <Trash2 size={16} />
                Clear All
              </button>
            )}
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-slate-500">
                  {scope === "all" && <th className="py-2">User</th>}
                  <th className="py-2">Date</th>
                  <th className="py-2">Weight ({unit})</th>
                  <th className="py-2">Body fat (%)</th>
                  <th className="py-2">Note</th>
                  <th className="py-2 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {sorted.length ? (
                  sorted.map((it) => (
                    <tr key={it.id} className="border-t">
                      {scope === "all" && (
                        <td className="py-2 text-slate-600">{it.userEmail || it.user_id.slice(0, 8)}</td>
                      )}
                      <td className="py-2">{formatDate(it.date)}</td>
                      <td className="py-2 font-medium">{toDisplay(it.kg).toFixed(1)}</td>
                      <td className="py-2">{it.fatPct != null ? Number(it.fatPct).toFixed(1) : "—"}</td>
                      <td className="py-2 text-slate-600">{it.note}</td>
                      <td className="py-2">
                        <div className="flex justify-end gap-2">
                          {it.user_id === user.id && (
                            <>
                              <button
                                onClick={() => onEdit(it)}
                                className="px-2 py-1 rounded-lg border hover:bg-slate-100 flex items-center gap-1"
                              >
                                <Pencil size={14} />
                                Edit
                              </button>
                              <button
                                onClick={() => onDelete(it.id)}
                                className="px-2 py-1 rounded-lg border hover:bg-rose-50 text-rose-600 flex items-center gap-1"
                              >
                                <Trash2 size={14} />
                                Delete
                              </button>
                            </>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))
                ) : (
                  <tr>
                    <td colSpan={scope === "all" ? 6 : 5} className="py-6 text-center text-slate-500">
                      No entries yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>

        <footer className="py-6 text-center text-xs text-slate-500">
          Signed in as {user?.email}. Sessions persist; sign out to end.{" "}
          {scope === "all" && (
            <span className="text-rose-600">All signed-in users can see everyone’s entries.</span>
          )}
        </footer>
      </main>
    </div>
  );
}

// ===== Small Components ======================================================
function ScopeSelector({ scope, setScope }) {
  return (
    <label className="px-3 py-1.5 rounded-xl border hover:bg-slate-100 flex items-center gap-2 cursor-pointer">
      <Eye size={16} />
      <span>View:</span>
      <select className="bg-transparent outline-none" value={scope} onChange={(e) => setScope(e.target.value)}>
        <option value="me">Me</option>
        <option value="all">All users</option>
      </select>
    </label>
  );
}

function PasswordAuth({ onSignIn, onSignUp }) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  return (
    <div className="w-full max-w-md p-6 bg-white border rounded-2xl shadow-sm">
      <div className="flex items-center gap-2 mb-4 text-xl font-semibold">
        <User size={18} /> Sign in
      </div>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSignIn(email, password);
        }}
        className="grid gap-3"
      >
        <label className="text-sm">Email</label>
        <input
          type="email"
          required
          className="px-3 py-2 rounded-xl border"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          placeholder="you@example.com"
        />
        <label className="text-sm">Password</label>
        <input
          type="password"
          required
          className="px-3 py-2 rounded-xl border"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="••••••••"
        />
        <div className="flex gap-2">
          <button type="submit" className="px-4 py-2 rounded-2xl bg-slate-900 text-white hover:bg-slate-800">
            Sign in
          </button>
          <button
            type="button"
            onClick={() => onSignUp(email, password)}
            className="px-4 py-2 rounded-2xl border hover:bg-slate-100"
          >
            Create account
          </button>
        </div>
      </form>
    </div>
  );
}
