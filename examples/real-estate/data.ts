export type Property = {
  slug: string;
  title: string;
  price: number;
  published: boolean;
  notes?: string;
};

export type PropertyCard = Pick<Property, 'slug' | 'title' | 'price'>;

export const properties: Property[] = [
  { slug: 'sea', title: 'Квартира у моря', price: 12_500_000, published: true },
  { slug: 'park', title: 'Студия у парка', price: 6_800_000, published: true },
  { slug: 'hidden', title: 'Квартира на ремонте', price: 7_200_000, published: false },
  { slug: 'old-town', title: 'Лофт в центре', price: 9_600_000, published: true },
  { slug: 'garden', title: 'Квартира с террасой', price: 14_900_000, published: true },
  { slug: 'bay', title: 'Студия у бухты', price: 8_100_000, published: true },
  { slug: 'hill', title: 'Квартира на сопке', price: 11_400_000, published: true },
];

export function publicCards(source: readonly Property[], limit: number): PropertyCard[] {
  return source.filter(property => property.published)
    .slice(0, limit)
    .map(({ slug, title, price }) => ({ slug, title, price }));
}
