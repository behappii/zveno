export type ContentFieldType = 'text' | 'textarea' | 'slug' | 'number' | 'boolean';

export type ContentField = {
  name: string;
  label: string;
  type: ContentFieldType;
  required?: boolean;
};

export type ContentTypeDefinition = {
  name: string;
  label: string;
  /** Additional types default to /<name>/:slug. Only the fixed segment can be customized. */
  path?: string;
  fields: readonly ContentField[];
};

export function defineType<T extends ContentTypeDefinition>(definition: T): T {
  if (!/^[a-z][a-z0-9-]*$/.test(definition.name)) {
    throw new Error(`Invalid content type name: ${definition.name}`);
  }
  const names = definition.fields.map((field) => field.name);
  if (new Set(names).size !== names.length) {
    throw new Error(`Fields in ${definition.name} must be unique`);
  }
  return definition;
}
