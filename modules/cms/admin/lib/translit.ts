const letters: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z', и: 'i', й: 'y',
  к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r', с: 's', т: 't', у: 'u', ф: 'f',
  х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch', ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
};

const maxLength = 80;

// Подсказка адреса по заголовку. Пустая строка, если из заголовка ничего не получилось:
// тогда адрес вводится вручную.
export function slugify(title: string): string {
  // Кириллица заменяется до нормализации: NFD разложил бы «й» и «ё»
  // на базовую букву и диакритику, и они превратились бы в «и» и «е».
  const latin = title
    .toLowerCase()
    .replace(/[а-яё]/g, (char) => letters[char] ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '');
  const slug = latin.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '');
  return slug.slice(0, maxLength).replace(/-+$/, '');
}
