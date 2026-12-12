<template>
  <div
    class="h-full w-full"
    @mouseenter="isHovered = true"
    @mouseleave="isHovered = false"
  >
    <img :class="$style.img" :src="resolvedSrc" />
    <teleport v-if="isHovered && !disabled" to="body">
      <div :class="$style.imgFullscreenWrapper">
        <img :class="$style.imgFullscreen" :src="resolvedSrc" />
      </div>
    </teleport>
  </div>
</template>

<script setup lang="ts">
import { shallowRef, watch } from "vue";
import { Host } from "../background/IPC";

const props = defineProps<{
  src: string;
  disabled?: boolean;
}>();

const isHovered = shallowRef(false);
const resolvedSrc = shallowRef("");
watch(() => props.src, (src, _, onCleanup) => {
  if (src.includes("://") || src.length < 32) {
    resolvedSrc.value = src.includes("://") ? src : `${import.meta.env.BASE_URL}images/${src}`;
    return;
  }
  resolvedSrc.value = "";
  const controller = new AbortController();
  let objectUrl: string | undefined;
  onCleanup(() => { controller.abort(); if (objectUrl) URL.revokeObjectURL(objectUrl); });
  void Host.authFetch(`/uploads/${encodeURIComponent(src)}`, { signal: controller.signal })
    .then(r => { if (!r.ok) throw new Error("Image load failed"); return r.blob(); })
    .then(blob => { if (!controller.signal.aborted) { objectUrl = URL.createObjectURL(blob); resolvedSrc.value = objectUrl; } })
    .catch(() => {});
}, { immediate: true });
</script>

<style lang="postcss" module>
.img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.imgFullscreenWrapper {
  position: fixed;
  top: 0;
  left: 0;
  width: 100%;
  height: 100%;
  display: flex;
  justify-content: center;
  align-items: center;
  padding: 1rem;
  pointer-events: none;
  z-index: 2147483647;
}

.imgFullscreen {
  max-height: 100%;
  border: 0.25rem solid theme("colors.gray.900");
  box-shadow:
    0 1px 3px 0 rgba(0, 0, 0, 0.75),
    0 1px 2px 0 rgba(0, 0, 0, 0.75);
}
</style>
