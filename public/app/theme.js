// Runs before the first paint, so a saved choice does not flash the other theme.
try {
  const saved = localStorage.getItem('theme');
  if (saved === 'light' || saved === 'dark') document.documentElement.dataset.theme = saved;
} catch { /* storage is off: follow the system */ }
