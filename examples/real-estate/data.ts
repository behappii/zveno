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

export function publicCards(source: readonly Property[], limit: number): PropertyCard[] {
  return source.filter(property => property.published)
    .slice(0, limit)
    .map(({ slug, title, price }) => ({ slug, title, price }));
}
