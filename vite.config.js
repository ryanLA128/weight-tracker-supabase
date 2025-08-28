// vite.config.js
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: 'autoUpdate',
      includeAssets: ['favicon.svg', 'robots.txt'],
      manifest: {
        name: 'Weight Tracker',
        short_name: 'Weights',
        description: 'Track weight and body fat with Supabase sync',
        theme_color: '#0f172a',
        background_color: '#ffffff',
        display: 'standalone',
        start_url: '/',
        scope: '/',
        icons: [
          { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' }
        ]
      },
      workbox: {
        // Optional: be explicit about not caching Supabase auth/data responses
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.origin.includes('.supabase.co') &&
              (url.pathname.startsWith('/auth/v1') ||
                url.pathname.startsWith('/rest/v1') ||
                url.pathname.startsWith('/storage/v1')),
            handler: 'NetworkOnly',
            options: { cacheName: 'supabase-live' }
          }
        ]
      }
    })
  ]
})
