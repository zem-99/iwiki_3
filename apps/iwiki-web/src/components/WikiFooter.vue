<template>
  <footer class="wiki-footer">
    <div class="iwiki-container wiki-footer__inner">
      <span>© {{ new Date().getFullYear() }} SoftLab</span>
    </div>
  </footer>
</template>

<style scoped>
.wiki-footer {
  border-top: 1px solid var(--iwiki-border-subtle);
  padding: 1rem 0;
  margin-top: auto;
}
.wiki-footer__inner {
  text-align: center;
  font-size: 0.75rem;
  color: var(--iwiki-muted-fg);
  letter-spacing: 0.01em;
}
</style>
