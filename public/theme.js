// Runs before the first paint so the theme never flashes
document.documentElement.dataset.theme = localStorage.theme
  ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
