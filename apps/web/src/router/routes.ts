import homePage from "../pages/home/index.vue";
import storyboardPage from "../pages/storyboard/index.vue";
import canvasPage from "../pages/canvas/index.vue";
import playerPage from "../pages/player/index.vue";
import notFoundPage from "../pages/notFound/index.vue";
import type {RouteLocationNormalized, RouteLocationRaw, RouteRecordRaw} from "vue-router";

export function persistentQuery(route: Pick<RouteLocationNormalized, "query">) {
    return route.query.desktop === "1" ? {desktop: "1"} : {};
}

function entry(route: Pick<RouteLocationNormalized, "query">): RouteLocationRaw {
    const projectId = String(route.query.project || route.query.drama || "");
    const canvasId = String(route.query.canvas || "");
    const query = persistentQuery(route);
    if (projectId && route.query.view === "player") return {name: "player", params: {projectId}, query};
    if (projectId) return {
        name: canvasId ? "canvas" : "projectEntry",
        params: {projectId, ...(canvasId ? {canvasId} : {})},
        query
    };
    const section = route.query.section;
    return {name: section === "projects" ? "project" : section === "assets" ? "assets" : "home", query};
}

export const routes: RouteRecordRaw[] = [
    {path: "/", redirect: entry},
    {path: "/app", redirect: entry},
    {path: "/app/home", name: "home", meta: {page: "home", section: "studio"}, component: homePage},
    {
        path: "/app/project",
        name: "project",
        meta: {page: "home", section: "projects"},
        component: () => import("../pages/project/index.vue")
    },
    {
        path: "/app/assets",
        name: "assets",
        meta: {page: "home", section: "assets"},
        component: () => import("../pages/assets/index.vue")
    },
    {path: "/app/storyboard", name: "storyboard", meta: {page: "storyboard"}, component: storyboardPage},
    {path: "/app/project/:projectId", name: "projectEntry", meta: {page: "canvas"}, component: canvasPage},
    {path: "/app/project/:projectId/canvas/:canvasId", name: "canvas", meta: {page: "canvas"}, component: canvasPage},
    {path: "/app/project/:projectId/player", name: "player", meta: {page: "player"}, component: playerPage},
    {path: "/:pathMatch(.*)*", name: "notFound", meta: {page: "notFound"}, component: notFoundPage},
];
