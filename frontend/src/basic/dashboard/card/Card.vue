<template>
  <!-- dashboard-page: the shared look of dashboard pages (global.css, "Dashboard page shell") -->
  <div class="card dashboard-page">
    <div
      class="card-header d-flex justify-content-between align-items-center"
      :style="{cursor: collapsable ? 'pointer' : 'auto'}"
      @click="toggleCollabs()"
    >
      <h5 class="card-title">
        <slot name="title">
          {{ title }}
        </slot>
      </h5>
      <div class="d-flex align-items-center gap-2">
        <div
          class="card-header-actions"
          @click.stop
        >
          <slot name="headerButtons" />
          <slot name="headerElements" />
        </div>
        <span v-if="collapsable">
          <LoadIcon
            color="grey"
            class="me-1"
            :icon-name="isCollapsed ? 'chevron-down' : 'chevron-up'"
          />
        </span>
      </div>
    </div>
    <TransitionGroup name="fade">
      <div
        v-if="!isCollapsed"
        class="card-body"
      >
        <slot name="body" />
      </div>
      <div
        v-if="!isCollapsed && $slots.footer"
        class="card-footer"
      >
        <slot name="footer" />
      </div>
    </TransitionGroup>
  </div>
</template>

<script>
import LoadIcon from "@/basic/Icon.vue";

/**
 * Basic card component for layouting
 *
 * Use this component to show a card with extra features including e.g. collapsing. Provides slots.
 * It is the frame of a dashboard page, so it always carries the dashboard page look (`dashboard-page`):
 * a page built on it, also one that comes in from another branch, matches the other dashboards.
 *
 * @param {String} title - title of the card
 * @param {Boolean} collapsable - whether the card is collapsable or not
 *
 * @author: Dennis Zyska, Nils Dycke
 */
export default {
  name: "BasicCard",
  components: {LoadIcon},
  props: {
    title: {
      type: String,
      required: false,
      default: ""
    },
    collapsable: {
      type: Boolean,
      required: false,
      default: false
    },
    collapsed: {
      type: Boolean,
      required: false,
      default: false
    }
  },
  emits: ["collapse"],
  data() {
    return {
      isCollapsed : false
    }
  },
  beforeMount() {
    this.isCollapsed = this.collapsed;
  },
  methods: {
    setCollapseState(collapse){
      this.isCollapsed = collapse;
    },
    toggleCollabs(){
      if(this.collapsable){
        this.isCollapsed = !this.isCollapsed;
        this.$emit("collapse", this.isCollapsed);
      }
    }
  }
}
</script>

<style scoped>

</style>