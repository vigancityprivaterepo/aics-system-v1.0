/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        // Softened white: every bg-white / text-white surface renders as a warm
        // off-white instead of pure #fff, cutting glare app-wide in one place.
        white: '#f9fafa',
        brand: {
          primary: '#047857',     // AdminLTE emerald, as in VUCRMS (was navy #0f2d52)
          green: '#10b981',       // emerald — unchanged
          teal: '#059669',        // emerald dark — unchanged
          dark: '#064e3b',        // sidebar from-color — unchanged
          darker: '#065f46',      // sidebar to-color — unchanged
          bg: '#f4f6f9',          // AdminLTE content background
          light: '#f0f4f8',       // neutral light (was mint #ecfdf5)
          muted: '#6b7280',       // consistent muted text token
        },
      },
      // Larger small text for case makers: xs 12->13.5px, sm 14->15px.
      fontSize: {
        xs: ['0.84375rem', { lineHeight: '1.2rem' }],
        sm: ['0.9375rem', { lineHeight: '1.375rem' }],
      },
      fontFamily: {
        // One typeface, AdminLTE's Source Sans (self-hosted, public/fonts), as in VUCRMS.
        display: ['"Source Sans 3"', '"Source Sans Pro"', 'system-ui', 'sans-serif'],
        body: ['"Source Sans 3"', '"Source Sans Pro"', 'system-ui', 'sans-serif'],
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
      animation: {
        'float': 'float 6s ease-in-out infinite',
        'float-delay': 'float 6s ease-in-out 2s infinite',
        'slide-up': 'slideUp 0.5s ease-out',
        'fade-in': 'fadeIn 0.4s ease-out',
        'step-fill': 'stepFill 0.45s ease-out both',
        'step-ring': 'stepRing 1.8s cubic-bezier(0, 0, 0.2, 1) infinite',
        'guide-in': 'guideIn 0.4s cubic-bezier(0.16, 1, 0.3, 1) both',
      },
      keyframes: {
        float: {
          '0%, 100%': { transform: 'translateY(0px)' },
          '50%': { transform: 'translateY(-12px)' },
        },
        slideUp: {
          from: { opacity: '0', transform: 'translateY(20px)' },
          to: { opacity: '1', transform: 'translateY(0)' },
        },
        fadeIn: {
          from: { opacity: '0' },
          to: { opacity: '1' },
        },
        stepRing: {
          '0%': { transform: 'scale(1)', opacity: '0.55' },
          '80%, 100%': { transform: 'scale(1.4)', opacity: '0' },
        },
        stepFill: {
          from: { transform: 'scaleX(0)' },
          to: { transform: 'scaleX(1)' },
        },
        guideIn: {
          from: { opacity: '0', transform: 'translateX(12px)' },
          to: { opacity: '1', transform: 'translateX(0)' },
        },
      },
    },
  },
  plugins: [],
}
