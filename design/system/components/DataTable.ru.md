# DataTable

[English](DataTable.md) · **Русский**

Таблица списков админки: заголовок-ссылка, серые служебные колонки, чипы языков и статус.

- Обёртка `zv-table-wrap`: `bg`, рамка `line`, радиус 12px, `overflow-x: auto`; таблица минимум 780px — на узком экране прокручивается внутри.
- Шапка: 13/500 `ink-3`, padding 12px 16px, линия `line`. Ячейки: padding 14px 16px, линия `line-faint`, текст `ink-3`; первая колонка — ссылка `ink` 600.
- Языки — чипы `zv-chip--lang`, статус — StatusBadge. Даты относительные: «сегодня, 15:20», «вчера», дальше «2 окт.».
- Под таблицей счётчик 13px `ink-3`: «6 записей», «8 файлов».

## Разметка-образец

Корень страницы — `.zv-admin`. Обёртки `zv-pad`, `zv-soft` и inline-стили с `padding`/`max-width` — только для витрины, в продукте их не переносите.

```html
<div class="zv-pad zv-stack zv-soft"><div class="zv-table-wrap"><table class="zv-table"><thead><tr><th scope="col">Заголовок</th><th scope="col">Тип</th><th scope="col">Языки</th><th scope="col">Статус</th><th scope="col">Изменено</th></tr></thead><tbody>
<tr><td><a href="#">Запуск Zveno 0.1</a></td><td>Новость</td><td><span class="zv-chip zv-chip--lang">RU</span></td><td><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--gray">Черновик</span></td><td>сегодня, 15:20</td></tr>
<tr><td><a href="#">О проекте</a></td><td>Страница</td><td><span class="zv-chip zv-chip--lang">RU</span> <span class="zv-chip zv-chip--lang">EN</span></td><td><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--blue">Опубликовано</span></td><td>вчера</td></tr>
<tr><td><a href="#">Как написать свой модуль</a></td><td>Статья</td><td><span class="zv-chip zv-chip--lang">RU</span></td><td><span class="zv-tag zv-tag--sm zv-tag--md zv-tag--violet">На проверке</span></td><td>2 окт.</td></tr>
</tbody></table></div><div class="zv-count">3 записи</div></div>
```
