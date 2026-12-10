import '../../../design/system/tokens.css';
import '../../../design/fonts.css';
import '../../../design/system/zveno.css';
import './admin.css';
import { mount } from 'svelte';
import App from './App.svelte';

const target = document.getElementById('app');
if (!target) throw new Error('Admin root element is missing');
mount(App, { target });
