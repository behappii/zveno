export type Property = {
  slug: string;
  title: string;
  price: number;
  city?: string;
  photos?: readonly string[];
  published: boolean;
  notes?: string;
};

export type PropertyCard = Pick<Property, 'slug' | 'title' | 'price'>;

const sea = '/real-estate/images/sea.jpg';
const park = '/real-estate/images/park.jpg';

export const properties: Property[] = [
  { slug: 'sea', title: 'Квартира у моря', price: 12_500_000, published: true, city: 'sea', photos: [sea] },
  { slug: 'park', title: 'Студия у парка', price: 6_800_000, published: true, city: 'park', photos: [park] },
  { slug: 'hidden', title: 'Квартира на ремонте', price: 7_200_000, published: false, city: 'park' },
  { slug: 'old-town', title: 'Лофт в центре', price: 9_600_000, published: true, city: 'park', photos: [park] },
  { slug: 'garden', title: 'Квартира с террасой', price: 14_900_000, published: true, city: 'sea', photos: [sea] },
  { slug: 'bay', title: 'Студия у бухты', price: 8_100_000, published: true, city: 'sea', photos: [sea] },
  { slug: 'hill', title: 'Квартира на сопке', price: 11_400_000, published: true, city: 'sea', photos: [sea] },
];

export function selectedCity(city?: string) {
  return city === 'sea' || city === 'park' ? city : '';
}

export function publicCards(source: readonly Property[], limit: number, query: Readonly<Record<string, string>>) {
  const city = selectedCity(query.city);
  const items = source.filter(property => property.published && (!city || property.city === city));
  const pages = Math.ceil(items.length / limit);
  const requested = /^[1-9][0-9]*$/.test(query.page) ? Number(query.page) : 1;
  const page = requested <= pages ? requested : 1;
  const cards = items.slice((page - 1) * limit, page * limit)
    .map(({ slug, title, price }) => ({ slug, title, price }));
  return { cards, page, pages, city };
}
