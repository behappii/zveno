type FieldBase = { name: string; label: string; required?: boolean };

export type ScalarField =
  | (FieldBase & { type: 'text'; maxLength?: number })
  | (FieldBase & { type: 'textarea'; maxLength?: number })
  | (FieldBase & { type: 'url' })
  | (FieldBase & { type: 'boolean' })
  | (FieldBase & { type: 'select'; options: readonly { value: string; label: string }[] })
  | (FieldBase & { type: 'image' })
  | (FieldBase & { type: 'richText' });

export type GroupField = FieldBase & {
  type: 'group';
  fields: readonly ScalarField[];
  min?: number;
  max?: number;
  itemLabel?: string;
};

export type BlockField = ScalarField | GroupField;

export type BlockMigration = (props: Record<string, unknown>) => Record<string, unknown>;

export type BlockDefinition = {
  name: string;
  label: string;
  version: number;
  fields: readonly BlockField[];
  migrations?: Readonly<Record<number, BlockMigration>>;
};
