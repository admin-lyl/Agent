import { createApp } from "vue";
import { createPinia } from "pinia";
import ElementPlus from "element-plus";
import "element-plus/dist/index.css";
import "element-plus/theme-chalk/dark/css-vars.css";
import "@vue-flow/core/dist/style.css";
import "@vue-flow/core/dist/theme-default.css";
import "@vue-flow/minimap/dist/style.css";
import app from "./app.vue";
import "./styles/global.css";
import router from "./router/index";

document.documentElement.classList.add("dark");
createApp(app).use(createPinia()).use(ElementPlus).use(router).mount("#app");
