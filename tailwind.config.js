/** @type {import('tailwindcss').Config} */
export default {
  darkMode: 'class',
  important: ':is(#saraban-root, #surveys-root)',
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['Anuphan', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'system-ui', 'sans-serif'],
        anuphan: ['Anuphan', 'sans-serif'],
        sarabun: ['"TH Sarabun New"', 'Sarabun', 'sans-serif'],
        'noto-serif-thai': ['"Noto Serif Thai"', 'serif'],
        mono: ['"JetBrains Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
        prompt: ['Anuphan', 'sans-serif'],
      },
      colors: {
        brand: {
          50: '#fafafa',
          100: '#f4f4f5',
          200: '#e4e4e7',
          300: '#d4d4d8',
          400: '#a1a1aa',
          500: '#52525b',
          600: '#3f3f46',
          700: '#27272a',
          800: '#18181b',
          900: '#0a0a0a',
          950: '#000000',
        },
        gold: {
          300: '#fde68a',
          400: '#fbbf24',
          500: '#d97706',
          600: '#92400e',
        }
      }
    },
  },
  plugins: [],
};
