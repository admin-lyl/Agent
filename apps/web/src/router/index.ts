import { createRouter, createWebHistory } from "vue-router";
import { persistentQuery, routes } from "./routes";

const router = createRouter({ history: createWebHistory(), routes });
router.beforeEach((to, from) => {
  const path = to.path.length > 1 ? to.path.replace(/\/+$/, "") : to.path;
  const query = { ...to.query, ...(from.query.desktop === "1" ? persistentQuery(from) : {}) };
  if (path !== to.path || to.query.desktop !== query.desktop) return { path, query, hash: to.hash, replace: true };
});
export default router;
