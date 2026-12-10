import type { ContactCopy } from '../../../packages/theme-kit/src/index.ts';

export function contactCopy(locale: string): ContactCopy {
  if (locale === 'ru') {
    return {
      title: 'Связаться с нами', name: 'Имя', email: 'Email', message: 'Сообщение',
      submit: 'Отправить сообщение', privacy: 'Политика конфиденциальности', summary: 'Проверьте поля формы',
      sent: 'Если сообщение было отправлено, оно принято к обработке.',
      nameHint: 'От 1 до 100 символов.', emailHint: 'От 1 до 320 символов.', messageHint: 'От 1 до 5000 символов.',
    };
  }
  return {
    title: 'Contact us', name: 'Name', email: 'Email', message: 'Message',
    submit: 'Send message', privacy: 'Privacy policy', summary: 'Check the form fields',
    sent: 'If a message was submitted, it has been accepted for processing.',
    nameHint: 'Between 1 and 100 characters.', emailHint: 'Between 1 and 320 characters.', messageHint: 'Between 1 and 5000 characters.',
  };
}
