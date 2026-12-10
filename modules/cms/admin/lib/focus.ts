// Возвращает фокус на кнопку блока или элемента группы после перестройки списка.
// Кнопки шапки помечены data-act, а сама шапка — data-head.
export function focusControl(root: ParentNode | null, key: string, acts: readonly string[]): boolean {
  const owner = root?.querySelector(`[data-key="${key}"]`);
  if (!owner) return false;
  for (const act of acts) {
    const button = owner.querySelector<HTMLButtonElement>(`:scope > [data-head] [data-act="${act}"]`);
    if (button && !button.disabled) {
      button.focus();
      return true;
    }
  }
  return false;
}
