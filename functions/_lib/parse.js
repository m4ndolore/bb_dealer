// Spec-parsing helpers shared between adapters
export function parseProcessor(text) {
  const t = String(text || '');
  if (/M5\s*Max/i.test(t)) return 'M5 Max';
  if (/M5\s*Pro/i.test(t)) return 'M5 Pro';
  if (/\bM5\b/i.test(t)) return 'M5';
  if (/M4\s*Max/i.test(t)) return 'M4 Max';
  if (/M4\s*Pro/i.test(t)) return 'M4 Pro';
  if (/\bM4\b/i.test(t)) return 'M4';
  if (/M3\s*Max/i.test(t)) return 'M3 Max';
  if (/M3\s*Pro/i.test(t)) return 'M3 Pro';
  if (/\bM3\b/i.test(t)) return 'M3';
  if (/M2\s*Max/i.test(t)) return 'M2 Max';
  if (/M2\s*Pro/i.test(t)) return 'M2 Pro';
  if (/\bM2\b/i.test(t)) return 'M2';
  if (/M1\s*Max/i.test(t)) return 'M1 Max';
  if (/M1\s*Pro/i.test(t)) return 'M1 Pro';
  if (/\bM1\b/i.test(t)) return 'M1';
  return null;
}

export function parseModelType(title) {
  const t = String(title || '');
  if (/MacBook Air/i.test(t)) return 'MacBook Air';
  if (/MacBook Pro/i.test(t)) return 'MacBook Pro';
  if (/Mac Mini/i.test(t)) return 'Mac Mini';
  if (/Mac Studio/i.test(t)) return 'Mac Studio';
  if (/iPad Pro/i.test(t)) return 'iPad Pro';
  if (/iPad Air/i.test(t)) return 'iPad Air';
  if (/\biPad\b/i.test(t)) return 'iPad';
  if (/OmniBook/i.test(t)) return 'OmniBook';
  if (/Spectre/i.test(t)) return 'Spectre';
  if (/Envy/i.test(t)) return 'Envy';
  if (/Pavilion/i.test(t)) return 'Pavilion';
  if (/Omen/i.test(t)) return 'Omen';
  if (/\bXPS\b/i.test(t)) return 'XPS';
  if (/Inspiron/i.test(t)) return 'Inspiron';
  if (/Latitude/i.test(t)) return 'Latitude';
  if (/Alienware/i.test(t)) return 'Alienware';
  if (/ThinkPad/i.test(t)) return 'ThinkPad';
  if (/IdeaPad/i.test(t)) return 'IdeaPad';
  if (/\bYoga\b/i.test(t)) return 'Yoga';
  if (/Legion/i.test(t)) return 'Legion';
  if (/ZenBook/i.test(t)) return 'ZenBook';
  if (/VivoBook/i.test(t)) return 'VivoBook';
  if (/\bROG\b/i.test(t)) return 'ROG';
  if (/\bTUF\b/i.test(t)) return 'TUF';
  if (/Surface Pro/i.test(t)) return 'Surface Pro';
  if (/Surface Laptop/i.test(t)) return 'Surface Laptop';
  if (/Surface Book/i.test(t)) return 'Surface Book';
  if (/Chromebook/i.test(t)) return 'Chromebook';
  if (/Galaxy Book/i.test(t)) return 'Galaxy Book';
  if (/\bGram\b/i.test(t)) return 'Gram';
  if (/Razer Blade/i.test(t)) return 'Razer Blade';
  if (/Galaxy Tab/i.test(t)) return 'Galaxy Tab';
  return null;
}

export function parseBrand(text) {
  const dashMatch = String(text || '').match(/^([A-Za-z]+(?:\s+[A-Za-z]+)?)\s*-\s*/);
  if (dashMatch) {
    const brand = dashMatch[1].trim();
    const known = ['Apple', 'HP', 'Dell', 'Lenovo', 'ASUS', 'Acer', 'Microsoft', 'Samsung', 'LG', 'Razer', 'MSI', 'Alienware', 'Google'];
    for (const k of known) {
      if (brand.toLowerCase() === k.toLowerCase()) return k;
    }
    return brand;
  }
  return null;
}
