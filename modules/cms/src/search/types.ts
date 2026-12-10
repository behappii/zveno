export type SearchQuery = { locale: string; q: string; page: number; perPage: number };
export type SearchResult = {
  items: readonly { title: string; href: string; excerpt: string }[];
  total: number;
};
export interface SearchStore { search(query: SearchQuery): Promise<SearchResult> }
