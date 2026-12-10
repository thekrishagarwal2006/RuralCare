/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      fontFamily: {
        sans: ['"Plus Jakarta Sans"', 'Inter', 'system-ui', '-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Roboto', 'sans-serif'],
      },
      colors: {
        navy: {
          DEFAULT: '#16324F',
          50: '#EEF3F8',
          100: '#D9E3EE',
          600: '#1D4268',
          700: '#16324F',
          800: '#10253B',
          900: '#0B1A2A',
        },
        tealcare: {
          DEFAULT: '#0D9488',
          50: '#F0FDFA',
          100: '#CCFBF1',
          600: '#0D9488',
          700: '#0F766E',
        },
        canvas: '#F5F7FA',
        surface: '#FFFFFF',
        ink: '#1E293B',
        muted: '#64748B',
        line: '#E2E8F0',
        clinical: {
          success: '#16A34A',
          warning: '#D97706',
          danger: '#DC2626',
          info: '#2563EB',
        },
      },
    },
  },
  plugins: [],
};
