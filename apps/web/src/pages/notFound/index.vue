<template>
  <main class="missingPage">
    <h1>页面不存在</h1>
    <p>请检查地址，或返回创作台继续。</p>
    <router-link :to="{ name: 'home', query: $route.query.desktop === '1' ? { desktop: '1' } : {} }">返回创作台
    </router-link>
  </main>
</template>
<style scoped>
.missingPage {
  display: grid;
  min-height: 100dvh;
  align-content: center;
  justify-items: center;
  gap: 12px;
  color: var(--h3-text);
  background: var(--h3-bg-page);
}

h1, p {
  margin: 0;
}

a {
  color: var(--h3-accent);
}
</style>
