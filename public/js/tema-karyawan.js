// public/js/tema-karyawan.js
// Tema Tailwind (dari desain Stitch) untuk halaman masuk dan aplikasi karyawan.
// Dimuat tepat SETELAH cdn.tailwindcss.com. Halaman admin & super admin tidak memakai berkas ini.
tailwind.config = {
  theme: {
    extend: {
      colors: {
        // Dipakai komponen bersama (pull-to-refresh) yang memakai nama warna "brand".
        brand: { 400: '#1A56DB', 600: '#003FB1' },
        'light-primary': '#003FB1',
        'light-on-primary': '#FFFFFF',
        'light-primary-container': '#1A56DB',
        'light-secondary': '#835400',
        'light-secondary-container': '#FFB957',
        'light-on-secondary-container': '#734A00',
        'light-error': '#BA1A1A',
        'light-error-container': '#FFDAD6',
        'light-on-error-container': '#93000A',
        'light-success-container': '#D8F2E1',
        'light-on-success-container': '#0E5A34',
        'light-surface': '#FAF8FF',
        'light-surface-container-lowest': '#FFFFFF',
        'light-surface-container-low': '#F3F3FE',
        'light-surface-container': '#EDEDF8',
        'light-surface-container-high': '#E7E7F3',
        'light-on-surface': '#191B23',
        'light-surface-variant': '#DFE1F3',
        'light-on-surface-variant': '#434654',
        'light-outline-variant': '#C3C5D7',
        'dark-primary': '#B5C4FF',
        'dark-surface-container-low': '#191B23',
        'dark-surface-container-high': '#282A32',
        'dark-on-surface': '#E2E1ED',
        'dark-on-surface-variant': '#C3C5D7',
        'dark-outline-variant': '#434654'
      },
      borderRadius: { sm: '6px', DEFAULT: '10px', md: '12px', lg: '16px', xl: '24px', full: '9999px' },
      spacing: {
        'gutter-xs': '4px', 'gutter-sm': '8px', 'gutter-md': '16px',
        'gutter-lg': '24px', 'gutter-xl': '32px', section: '40px', 'page-margin': '24px'
      },
      fontFamily: {
        headline: ['Rubik', 'sans-serif'],
        body: ['"Plus Jakarta Sans"', 'sans-serif']
      },
      fontSize: {
        'display-lg-mobile': ['32px', { lineHeight: '38px', letterSpacing: '-0.4px', fontWeight: '700' }],
        'headline-lg-mobile': ['28px', { lineHeight: '34px', letterSpacing: '-0.25px', fontWeight: '700' }],
        'headline-md': ['22px', { lineHeight: '28px', letterSpacing: '-0.15px', fontWeight: '600' }],
        'title-md': ['18px', { lineHeight: '24px', fontWeight: '600' }],
        'body-md': ['14px', { lineHeight: '21px', fontWeight: '400' }],
        'label-lg': ['15px', { lineHeight: '20px', letterSpacing: '0.1px', fontWeight: '600' }],
        'label-md': ['13px', { lineHeight: '18px', letterSpacing: '0.15px', fontWeight: '600' }],
        'label-sm': ['12px', { lineHeight: '16px', letterSpacing: '0.2px', fontWeight: '500' }]
      }
    }
  }
};
