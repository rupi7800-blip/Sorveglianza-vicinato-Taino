// Ridisegna le icone (richiede Playwright installato).
const { chromium } = require('playwright');
const scudo = (sfondo, colore, punto) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" width="100%" height="100%">
  <rect width="100" height="100" fill="${sfondo}"/>
  <path d="M50 16 78 27v22c0 18-12 29-28 35C34 78 22 67 22 49V27z" fill="${colore}"/>
  <rect x="45" y="32" width="10" height="27" rx="5" fill="${punto}"/><circle cx="50" cy="69" r="6" fill="${punto}"/></svg>`;
(async () => {
  const b = await chromium.launch();
  const p = await b.newPage();
  for (const [file, lato, svg] of [
    ['icona-192', 192, scudo('#b3261e', '#fff', '#b3261e')],
    ['icona-512', 512, scudo('#b3261e', '#fff', '#b3261e')],
    ['distintivo', 96, scudo('transparent', '#fff', 'transparent')],
  ]) {
    await p.setViewportSize({ width: lato, height: lato });
    await p.setContent(`<style>body{margin:0;width:${lato}px;height:${lato}px}</style>${svg}`);
    await p.screenshot({ path: `public/${file}.png`, omitBackground: true });
  }
  await b.close();
})();
