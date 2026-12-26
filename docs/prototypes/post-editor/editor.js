import { Editor, Node } from '@tiptap/core';
import { richTextExtensions } from '../../../packages/admin/src/kit/rich-text/extensions.ts';
import { isSafeRichTextHref } from '../../../packages/block-kit/src/rich-text-tree.ts';

const $ = selector => document.querySelector(selector);
const all = selector => document.querySelectorAll(selector);
const paths = {
  back: 'M20 12H4m7-7-7 7 7 7',
  check: 'M22 11v1a10 10 0 1 1-6-9M8 11l4 4L22 4',
  eye: 'M2 12Q12-4 22 12Q12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  panel: 'M5 4h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V6q0-2 2-2M15 4v16',
  pen: 'M3 21l5-1L21 7l-4-4L4 16ZM14 6l4 4',
  down: 'M6 9l6 6 6-6', close: 'M6 6l12 12M18 6 6 18', ok: 'M4 12l5 5L20 6',
  link: 'M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7L12 5m2 6a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7L12 19',
  bold: 'M6 12h8a4.25 4.25 0 0 0 0-8.5H6v17h9a4.25 4.25 0 0 0 0-8.5',
  italic: 'M10 4h10M4 20h10M15 4 9 20',
  list: 'M9 6h12M9 12h12M9 18h12M3 6h1M3 12h1M3 18h1',
  ordered: 'M10 7h11M10 17h11M3 4l1-1v6M3 9h2M2 15a2 2 0 1 1 4 0l-4 5h4',
  quote: 'M3 6h7v7q0 4-6 6l2-6H3ZM14 6h7v7q0 4-6 6l2-6h-3Z',
  image: 'M5 3h14q2 0 2 2v14q0 2-2 2H5q-2 0-2-2V5q0-2 2-2M4 18l5-5 3 3 5-6 4 5M10 8a1.5 1.5 0 1 1-3 0 1.5 1.5 0 1 1 3 0',
  undo: 'M8 4 3 9l5 5M3 9h11a6 6 0 0 1 6 6v3',
  redo: 'M16 4l5 5-5 5M21 9H10a6 6 0 0 0-6 6v3',
  focus: 'M3 9V4h5M16 4h5v5M3 15v5h5M16 20h5v-5',
  exit: 'M8 4v5H3M16 4v5h5M8 20v-5H3M16 20v-5h5',
  reset: 'M3 4v6h6M3 10a9 9 0 1 1 2 8',
  user: 'M16 7a4 4 0 1 1-8 0 4 4 0 1 1 8 0M4 21v-2a5 5 0 0 1 5-5h6a5 5 0 0 1 5 5v2',
  world: 'M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0M3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18',
  calendar: 'M5 5h14q2 0 2 2v12q0 2-2 2H5q-2 0-2-2V7q0-2 2-2M3 10h18M8 3v4M16 3v4',
};
function icon(name) {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(svg.namespaceURI, 'path');
  path.setAttribute('d', paths[name]);
  for (const [k,v] of Object.entries({ viewBox:'0 0 24 24', fill:'none', stroke:'currentColor',
    'stroke-width':name === 'bold' ? 3 : 2, 'stroke-linecap':'round','stroke-linejoin':'round','aria-hidden':'true' })) svg.setAttribute(k,v);
  svg.append(path);
  return svg;
}
all('[data-icon]').forEach(i => i.replaceWith(icon(i.dataset.icon)));
all('[data-close]').forEach(b => b.onclick = () => b.closest('dialog').close());

const key = 'zveno.post.mock.v1';
let data;
try { data = JSON.parse(localStorage.getItem(key)); } catch {}
data ??= {
  cover: 'park', categories: { 'Дом и интерьер':true, 'Советы':false, 'Вдохновение':false },
  tags: ['Свет', 'Дизайн'],
};
const fields = ['title', 'slug', 'excerpt', 'date', 'seoTitle', 'description'];
for (const name of fields) {
  const field = $('#' + name);
  if (data[name] !== undefined) field.value = data[name];
  field.oninput = save;
}
$('#noindex').checked = !!data.noindex;
$('#noindex').onchange = save;
const photos = { park:'Светлая студия с обеденным столом', sea:'Диван, подвесные светильники и лестница с подсветкой в гостиной' };
// В макете для изображений достаточно двух локальных фотографий.
const Photo = Node.create({
  name: 'photo', group: 'block', atom: true, draggable: true,
  addAttributes: () => ({ photo: { default:'sea' } }),
  parseHTML: () => [{ tag:'img[data-photo]', getAttrs: el => ({ photo: el.dataset.photo }) }],
  renderHTML({node}) {
    const photo = node.attrs.photo === 'park' ? 'park' : 'sea';
    return ['img', { src:'/' + photo + '.jpg', alt:photos[photo], 'data-photo':photo }];
  },
});
const sample = `
  <p>Утром здесь пьют кофе, днём работают за ноутбуком, а вечером собираются всей семьёй. Для каждой из этих задач нужен свой свет. Разберём на примере одной гостиной, как его настроить.</p>
  <img data-photo="sea">
  <h2>1. Мягкий общий свет</h2>
  <p>В этой комнате светодиодная лента спрятана за карнизом. Свет отражается от потолка, и в комнате становится светлее без резких теней. Особенно это заметно у окна в пасмурный день.</p>
  <h2>2. Свет для чтения</h2>
  <p>Поставьте торшер сбоку от дивана, чуть позади плеча. Сядьте с книгой и проверьте, где проходит край абажура. Если лампа видна, опустите его немного ниже.</p>
  <blockquote><p>Попробуйте выключить верхний свет. Если читать по-прежнему удобно, торшер стоит на своём месте.</p></blockquote>
  <h2>3. За обеденным столом</h2>
  <p>Подвесные светильники над столом собирают свет в центре столешницы. Отрегулируйте их высоту так, чтобы сидящие напротив видели друг друга. Для позднего ужина оставьте включёнными только подвесы и подсветку лестницы.</p>`;
const editor = new Editor({
  element: $('#body'), extensions: [...richTextExtensions(), Photo], injectCSS: false,
  content:data.doc ?? sample,
  editorProps: { attributes: { class:'prose', role:'textbox', 'aria-label':'Текст записи', 'aria-multiline':'true' } },
  onUpdate: () => save(), onTransaction: ({editor}) => formatState(editor),
});
function formatState(current) {
  $('#type').value = String(current.getAttributes('heading').level ?? 0);
  for (const button of all('[data-command]')) {
    const cmd = button.dataset.command;
    if (cmd === 'undo' || cmd === 'redo') button.disabled = !current.can()[cmd]();
    else button.setAttribute('aria-pressed', current.isActive(cmd));
  }
  $('#link').setAttribute('aria-pressed', current.isActive('link'));
}
function updateInfo() {
  const n = editor.getText().match(/\S+/g)?.length ?? 0;
  const word = {one:'слово', few:'слова', many:'слов'}[new Intl.PluralRules('ru').select(n)] ?? 'слов';
  $('#count').textContent = n + ' ' + word;
  $('#reading').textContent = Math.max(1,Math.ceil(n/180)) + ' мин чтения';
  $('#searchTitle').textContent = $('#seoTitle').value || $('#title').value;
  $('#searchPath').textContent = '/blog/' + $('#slug').value;
  $('#searchText').textContent = $('#description').value || $('#excerpt').value;
}
function save() {
  for (const name of fields) data[name] = $('#' + name).value;
  data.doc = editor.getJSON();
  data.noindex = $('#noindex').checked;
  updateInfo();
  try { localStorage.setItem(key,JSON.stringify(data)); $('#saved').textContent = 'Сохранено локально'; }
  catch { $('#saved').textContent = 'Сохранение недоступно'; }
}
formatState(editor);
save();
const actions = { bold:'toggleBold', italic:'toggleItalic', bulletList:'toggleBulletList',
  orderedList:'toggleOrderedList', blockquote:'toggleBlockquote', undo:'undo', redo:'redo' };
all('[data-command]').forEach(b => b.onclick = () => editor.chain().focus()[actions[b.dataset.command]]().run());
$('.tools').onmousedown = e => { if (e.target.closest('button')) e.preventDefault(); };
$('#type').onchange = e => {
  const level = Number(e.target.value);
  const chain = editor.chain().focus();
  (level ? chain.setHeading({level}) : chain.setParagraph()).run();
};
const slug = $('#slug');
$('#editSlug').onclick = () => { slug.readOnly = false; slug.focus(); slug.select(); };
slug.onblur = () => { slug.readOnly = true; };
slug.onkeydown = e => { if (['Enter','Escape'].includes(e.key)) slug.blur(); };
$('#link').onclick = () => {
  $('#href').value = editor.getAttributes('link').href || '';
  $('#href').setCustomValidity('');
  $('#links').showModal();
};
$('#href').oninput = e => e.target.setCustomValidity('');
$('#links form').onsubmit = e => {
  e.preventDefault();
  const href = $('#href').value.trim();
  if (href && !isSafeRichTextHref(href)) {
    $('#href').setCustomValidity('Введите ссылку https:// или путь от корня сайта.');
    return $('#href').reportValidity();
  }
  $('#links').close();
  const chain = editor.chain().focus().extendMarkRange('link');
  if (!href) chain.unsetLink().run();
  else if (editor.state.selection.empty && !editor.isActive('link')) chain.insertContent({type:'text',text:href,marks:[{type:'link',attrs:{href}}]}).run();
  else chain.setLink({href}).run();
};
function setCover() {
  $('.cover').hidden = !data.cover;
  $('#changeCover').textContent = data.cover ? 'Заменить' : 'Выбрать';
  if (!data.cover) return;
  $('#cover').src = '/' + data.cover + '.jpg';
  $('#cover').alt = photos[data.cover];
}
setCover();
let pickingCover = false;
$('#removeCover').onclick = () => { data.cover = null; setCover(); save(); };
$('#media').onclick = () => { pickingCover = false; $('#picker').showModal(); };
$('#changeCover').onclick = () => { pickingCover = true; $('#picker').showModal(); };
all('[data-image]').forEach(b => b.onclick = () => {
  $('#picker').close();
  const photo = b.dataset.image;
  if (pickingCover) { data.cover = photo; setCover(); save(); }
  else editor.chain().focus().insertContent({type:'photo',attrs:{photo}}).run();
});
function renderCategories() {
  $('#checks').replaceChildren();
  for (const [name,checked] of Object.entries(data.categories)) {
    const label = document.createElement('label');
    label.className = 'zv-check';
    const input = document.createElement('input');
    input.type = 'checkbox';
    input.checked = checked;
    input.onchange = () => { data.categories[name] = input.checked; save(); };
    label.append(input,name);
    $('#checks').append(label);
  }
}
renderCategories();
$('#addCategory').onclick = () => {
  const form = $('#newCategory');
  form.hidden = !form.hidden;
  $('#addCategory').textContent = form.hidden ? 'Добавить' : 'Отмена';
  if (!form.hidden) form.elements[0].focus();
};
$('#newCategory').onsubmit = e => {
  e.preventDefault();
  const field = e.target.elements[0];
  const name = field.value.trim();
  if (!name) return;
  data.categories = {...data.categories,[name]:true};
  field.value = '';
  renderCategories(); save(); $('#addCategory').click();
};
function renderTags() {
  all('#tags button').forEach(b => b.remove());
  data.tags.forEach((name,index) => {
    const button = document.createElement('button');
    button.setAttribute('aria-label','Убрать тег ' + name);
    const chip = document.createElement('span');
    chip.className = 'zv-chip zv-chip--blue';
    chip.append(name,icon('close'));
    button.append(chip);
    button.onclick = () => { data.tags.splice(index,1); renderTags(); save(); $('#tag').focus(); };
    $('#tag').before(button);
  });
}
renderTags();
function addTag() {
  const name = $('#tag').value.trim();
  if (name && !data.tags.includes(name)) { data.tags.push(name); renderTags(); save(); }
  $('#tag').value = '';
}
$('#tag').onblur = addTag;
$('#tag').onkeydown = e => { if (['Enter',','].includes(e.key)) { e.preventDefault(); addTag(); } };
function schedule(enabled) {
  $('#schedule').replaceChildren(enabled ? 'По графику' : 'Сразу',icon('down'));
  $('#schedule').setAttribute('aria-expanded', enabled);
  $('#date').hidden = !enabled;
  if (!enabled) $('#date').value = '';
}
schedule(Boolean(data.date));
$('#schedule').onclick = () => { schedule($('#date').hidden); save(); };
all('nav [aria-controls]').forEach(b => b.onclick = () => {
  for(const tab of all('nav [aria-controls]')) {
    tab.setAttribute('aria-pressed',tab === b);
    $('#' + tab.getAttribute('aria-controls')).hidden = tab !== b;
  }
});
const mobile = matchMedia('(max-width: 899px)');
const panel = $('#panel');
const settings = $('#settings');
function showPanel(show) {
  panel.hidden = !show;
  settings.setAttribute('aria-expanded',show);
  const overlay = show && mobile.matches;
  $('#shade').hidden = !overlay;
  $('main').inert = $('header').inert = overlay;
  if (overlay) $('#close').focus();
}
showPanel(!mobile.matches);
mobile.onchange = () => showPanel(!mobile.matches && !document.body.classList.contains('focus'));
settings.onclick = () => showPanel(panel.hidden);
$('#close').onclick = $('#shade').onclick = () => { showPanel(false); settings.focus(); };
let restorePanel;
$('#focus').onclick = () => {
  const active = document.body.classList.toggle('focus');
  if (active) restorePanel = !panel.hidden;
  showPanel(!active && restorePanel && !mobile.matches);
  $('#focus').replaceChildren(icon(active ? 'exit' : 'focus'));
  $('#focus').setAttribute('aria-pressed',active);
  $('#focus').title = active ? 'Выйти из режима фокуса (Esc)' : 'Режим фокуса';
};
document.addEventListener('keydown', e => {
  if ($('dialog[open]')) return;
  if (e.key === 'Escape') {
    if (mobile.matches && !panel.hidden) $('#close').click();
    else if (document.body.classList.contains('focus')) $('#focus').click();
  }
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k' && editor.isFocused) {
    e.preventDefault(); $('#link').click();
  }
});
$('#preview').onclick = () => {
  $('#reader h1').textContent = $('#title').value || 'Без названия';
  const content = editor.view.dom.cloneNode(true);
  content.querySelectorAll('.ProseMirror-trailingBreak').forEach(node => node.remove());
  $('#copy').replaceChildren(...content.childNodes);
  $('#reader').showModal();
  $('#reader').scrollTop = 0;
};
function confirmAction(title, text, action, callback) {
  $('#question').textContent = title;
  $('#confirmation p').textContent = text;
  $('#confirm').textContent = action;
  $('#confirm').onclick = () => { $('#confirmation').close(); callback(); };
  $('#confirmation').showModal();
}
$('#publish').onclick = () => confirmAction('Проверка перед публикацией',
  'Это макет. Изменения сохранены в этом браузере. На сайт ничего не отправится.',
  'Посмотреть запись', () => $('#preview').click());
$('#reset').onclick = () => confirmAction('Вернуть исходную запись?',
  'Изменения в этом макете будут удалены из браузера.', 'Сбросить', () => { localStorage.removeItem(key); location.reload(); });
