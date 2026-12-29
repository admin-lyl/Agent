<template>
      <section class="projectsPage">
        <div class="sectionHeading">
          <div>
            <h1>项目</h1>
            <p class="workspacePath">最近打开的项目，可位于不同文件夹。</p>
          </div>
          <div class="sectionActions">
            <button class="textButton" type="button" @click="openExistingProject">打开已有项目</button>
            <button class="textButton" type="button" @click="openPicker('batch')">批量导入</button>
            <button class="createButton" @click="openCreateDialog"><span>新建项目</span><b>＋</b></button>
          </div>
        </div>
        <div v-if="projects.length" class="projectGrid">
          <projectMediaCard v-for="project in projects" :key="project.id" :project="project" @open="openMedia" @open-canvas="openProductionCanvas" @rename="rename" @remove="remove" />
          <button class="newProjectCard" type="button" @click="openExistingProject">
            <span class="newProjectIcon">↗</span><strong>打开已有项目</strong><span>选择项目文件夹并打开</span>
          </button>
        </div>
        <div v-else class="emptyProjects">
          <span class="emptyOrbit">＋</span><strong>这里还没有项目</strong>
          <p>新项目会保存在当前保存位置。</p>
          <button class="createButton" @click="openCreateDialog"><span>新建项目</span><b>↗</b></button>
        </div>
      </section>

</template>
<script setup lang="ts">
import { useMainContext } from "../../layouts/mainContext";
const { projectMediaCard, section, projects, openMedia, openProductionCanvas, openPicker, openExistingProject, openCreateDialog, rename, remove } = useMainContext();
</script>
<style scoped src="../../styles/main.css"></style>
