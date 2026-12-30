import {createApp} from 'vue'
import App from './App.vue'
import './style.css';
// The PDF dialog must still be styled when a failed lazy import is retried.
import './components/pdf-dialog.css';
import 'katex/dist/katex.min.css';

createApp(App).mount('#app')
