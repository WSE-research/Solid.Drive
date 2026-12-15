/**
 * A `translate` function for tests that looks keys up in the English
 * locale and fills in `{{placeholders}}`, so a test can check the words the
 * user reads, not only the key.
 */
import en from '@/app/locales/en.json';

type Messages = { [key: string]: string | Messages };

export function englishTranslate(key: string, options?: Record<string, unknown> | string): string {
  const found = key.split('.').reduce<string | Messages | undefined>(
    (node, part) => (typeof node === 'object' ? node[part] : undefined),
    en as Messages,
  );
  if (typeof found !== 'string') return typeof options === 'string' ? options : key;
  const values = typeof options === 'object' ? options : {};
  return found.replace(/\{\{(\w+)\}\}/g, (_match, name: string) => String(values[name] ?? ''));
}
