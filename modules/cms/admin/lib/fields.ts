export type FormValue = string | boolean;

export type FieldInfo = {
  name: string;
  label: string;
  type: 'text' | 'textarea' | 'slug' | 'number' | 'boolean';
  required?: boolean;
};

export function inputType(type: FieldInfo['type']): 'text' | 'textarea' | 'boolean' {
  if (type === 'textarea' || type === 'boolean') return type;
  return 'text';
}

export function toFormValues(
  fields: readonly FieldInfo[],
  data: Record<string, unknown>,
): Record<string, FormValue> {
  const values: Record<string, FormValue> = {};
  for (const field of fields) {
    const stored = data[field.name];
    if (field.type === 'boolean') values[field.name] = stored === true;
    else values[field.name] = stored === undefined || stored === null ? '' : String(stored);
  }
  return values;
}

// Пустые значения не отправляются: обязательность проверяет сервер по описанию типа.
export function toData(
  fields: readonly FieldInfo[],
  values: Record<string, FormValue>,
): { data: Record<string, unknown>; errors: Record<string, string> } {
  const data: Record<string, unknown> = {};
  const errors: Record<string, string> = {};
  for (const field of fields) {
    const value = values[field.name];
    if (field.type === 'boolean') {
      data[field.name] = value === true;
      continue;
    }
    const text = typeof value === 'string' ? value : '';
    if (text.trim() === '') continue;
    if (field.type === 'number') {
      const number = Number(text.trim().replace(',', '.'));
      if (Number.isFinite(number)) data[field.name] = number;
      else errors[`data.${field.name}`] = 'Введите число.';
    } else if (field.type === 'textarea') {
      data[field.name] = text;
    } else {
      data[field.name] = text.trim();
    }
  }
  return { data, errors };
}
