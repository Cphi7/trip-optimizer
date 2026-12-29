import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import { router } from './router'
import 'leaflet/dist/leaflet.css'
import './styles.css'
import { useTripStore } from './stores/trip'

const app = createApp(App)
const pinia = createPinia()
app.use(pinia)
app.use(router)

const store = useTripStore(pinia)
void store.init()

app.mount('#app')
