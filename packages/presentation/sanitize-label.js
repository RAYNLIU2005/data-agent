// Only labels from the selected host connector flow through this boundary.
export function sanitizedLabel(label) {
  if(typeof label!=='string')return '';
  const safe=label.replace(/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/g,' ').trim().replace(/\s+·\s+(?:Desktop|正式)$/u,'');
  return [...safe].slice(0,64).join('');
}
