/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        ink: {
          950: '#08080c',
          900: '#0d0d13',
          850: '#111118',
          800: '#16161f',
          700: '#1e1e2a',
          600: '#2a2a39',
        },
        brand: {
          300: '#b9a8ff',
          400: '#9a82ff',
          500: '#7c5cff',
          600: '#6947eb',
          700: '#5737c6',
        },
        ember: {
          400: '#ff9a6b',
          500: '#ff7a59',
        },
      },
      boxShadow: {
        panel: '0 18px 50px -24px rgba(0,0,0,0.9)',
        glow: '0 0 0 1px rgba(124,92,255,0.35), 0 12px 36px -12px rgba(124,92,255,0.55)',
      },
      keyframes: {
        'fade-up': {
          '0%': { opacity: '0', transform: 'translateY(8px)' },
          '100%': { opacity: '1', transform: 'translateY(0)' },
        },
        shimmer: {
          '0%': { backgroundPosition: '-200% 0' },
          '100%': { backgroundPosition: '200% 0' },
        },
      },
      animation: {
        'fade-up': 'fade-up .22s ease-out both',
        shimmer: 'shimmer 1.8s linear infinite',
      },
    },
  },
  plugins: [],
};