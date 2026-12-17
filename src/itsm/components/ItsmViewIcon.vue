<script setup>
/**
 * @author： 魏阳阳
 * @desc：ITSM 拓扑 - 视图模式渐变徽标（全部 / 拓扑图 / 明细表），可多处复用
 * @date： 2026-11-25
 */
import { computed, ref, useId, watch } from 'vue'

const props = defineProps({
  // both 全部 / graph 仅拓扑图 / table 仅明细表
  mode: { type: String, default: 'both' },
  size: { type: Number, default: 26 },
  title: { type: String, default: '' },
})

// 同页多处使用时渐变 id 必须唯一，避免 SVG id 冲突
const gradientId = `itsm-view-icon-grad-${useId()}`
const dimension = computed(() => `${props.size}px`)

// 切换方向：按模式在选项中的先后决定滑动方向（与右侧分段开关的滑块同向）
const MODE_ORDER = ['both', 'graph', 'table']
const direction = ref('forward')
const prevMode = ref(props.mode)
watch(
  () => props.mode,
  (next) => {
    const prevIndex = MODE_ORDER.indexOf(prevMode.value)
    const nextIndex = MODE_ORDER.indexOf(next)
    direction.value = nextIndex >= prevIndex ? 'forward' : 'backward'
    prevMode.value = next
  }
)
const slideName = computed(() => `itsm-view-slide-${direction.value}`)
</script>

<template>
  <span class="itsm-view-icon" :style="{ width: dimension, height: dimension }" :title="title || undefined">
    <!-- 整个徽标做水平滑动切换：旧图向左/右滑出，新图从另一侧滑入，图标本体不做缩放，避免“跳动” -->
    <Transition :name="slideName">
      <svg :key="mode" viewBox="0 0 24 24" :width="size" :height="size" aria-hidden="true">
        <defs>
          <linearGradient :id="gradientId" x1="0" y1="0" x2="1" y2="1">
            <stop stop-color="#5B7FFF" />
            <stop offset="1" stop-color="#764BA2" />
          </linearGradient>
        </defs>
        <rect x="0" y="0" width="24" height="24" rx="7" :fill="`url(#${gradientId})`" />
        <g fill="none" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">
          <!-- 仅明细表：带表头的表格 -->
          <template v-if="mode === 'table'">
            <rect x="5" y="5.5" width="14" height="13" rx="2" />
            <path d="M5 9.5h14M9.5 9.5v9" />
          </template>
          <!-- 仅拓扑图：节点与连线 -->
          <template v-else-if="mode === 'graph'">
            <circle cx="7" cy="12" r="1.9" />
            <circle cx="17" cy="7" r="1.9" />
            <circle cx="17" cy="17" r="1.9" />
            <path d="M8.7 11.2l6.8-3.1M8.7 12.8l6.8 3.1" />
          </template>
          <!-- 全部：上下两个面板 -->
          <template v-else>
            <rect x="5" y="5" width="14" height="6" rx="1.6" />
            <rect x="5" y="13" width="14" height="6" rx="1.6" />
          </template>
        </g>
      </svg>
    </Transition>
  </span>
</template>

<style scoped>
.itsm-view-icon {
  position: relative;
  display: inline-block;
  flex-shrink: 0;
  overflow: hidden;
  border-radius: 6px;
  filter: drop-shadow(0 2px 4px rgba(91, 127, 255, 0.35));
}

/* 绝对定位叠放：滑入滑出期间不占布局，图标位置与尺寸始终固定 */
.itsm-view-icon svg {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

/* 同向滑动：前进时新图从右进、旧图往左出；后退时反向 */
.itsm-view-slide-forward-enter-active,
.itsm-view-slide-forward-leave-active,
.itsm-view-slide-backward-enter-active,
.itsm-view-slide-backward-leave-active {
  transition: transform 0.22s ease, opacity 0.22s ease;
}

.itsm-view-slide-forward-enter-from {
  transform: translateX(100%);
  opacity: 0;
}

.itsm-view-slide-forward-leave-to {
  transform: translateX(-100%);
  opacity: 0;
}

.itsm-view-slide-backward-enter-from {
  transform: translateX(-100%);
  opacity: 0;
}

.itsm-view-slide-backward-leave-to {
  transform: translateX(100%);
  opacity: 0;
}
</style>
