<template>
  <div class="d-flex align-items-center justify-content-center min-vh-100 p-3 bg-body-tertiary">
    <div class="card error-card text-center p-5">
      <BasicIcon icon-name="exclamation-triangle-fill" :size="56" class="text-danger mx-auto" />
      <h1 class="h4 mt-4">{{ error.title }}</h1>
      <p class="text-muted mb-4">{{ error.message }}</p>
      <router-link to="/" class="btn btn-primary mx-auto">
        <BasicIcon icon-name="house" class="me-2" />{{ $t('errors.page.goToDashboard') }}
      </router-link>
    </div>
  </div>
</template>

<script>
/**
 * Full-page error of Study.vue and Document.vue, e.g. when the study or document does not exist or the
 * user has no access
 *
 * @author Ilyas Mohammed
 */
import BasicIcon from "@/basic/Icon.vue";

export default {
  name: "StudyErrorPage",
  components: {BasicIcon},
  props: {
    // The error to show, with title and message
    error: {
      type: Object,
      required: true,
    },
  },
}
</script>

<style scoped>
.error-card {
  max-width: 500px;
}
</style>
