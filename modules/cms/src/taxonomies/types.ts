export type TaxonomyDefinition = {
  name: string;
  hierarchical: boolean;
  contentTypes: readonly string[];
};

export type TermFields = { slug: string; name: string; parentId?: number | null };
export type TermScope = { taxonomy: string; locale: string };
