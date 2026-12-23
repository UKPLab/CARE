<template>
  <BasicPopupMenu placement="top" align="start">
    <template #trigger="{ open, toggle }">
      <BasicButton
          class="btn-icon btn-sm composer-model"
          aria-haspopup="menu"
          :aria-expanded="open"
          :disabled="disabled"
          @click="toggle"
      >
        <BasicIcon icon-name="cpu" :size="15" />
        <span class="text-truncate">{{ selectedModelName }}</span>
        <BasicIcon icon-name="chevron-down" :size="14" />
      </BasicButton>
    </template>
    <div class="care-native-menu__group">{{ $t('ai.chat.switchModel') }}</div>
    <BasicButton
        v-for="model in models"
        :key="model.id"
        class="popup-menu-item"
        role="menuitemradio"
        :aria-checked="Number(model.id) === selectedModelId"
        @click="$emit('update:selectedModelId', Number(model.id))"
    >
      <BasicIcon icon-name="cpu" :size="15" />
      <span class="flex-grow-1">{{ model.name }}</span>
      <BasicIcon
          v-if="Number(model.id) === selectedModelId"
          icon-name="check2"
          :size="15"
      />
    </BasicButton>
    <BasicButton v-if="models.length === 0" class="popup-menu-item" disabled>
      {{ $t('ai.chat.noModels') }}
    </BasicButton>
  </BasicPopupMenu>
</template>

<script>
import BasicButton from "@/basic/Button.vue";
import BasicIcon from "@/basic/Icon.vue";
import BasicPopupMenu from "@/basic/PopupMenu.vue";

export default {
  name: "AiConversationModelPicker",
  components: {BasicButton, BasicIcon, BasicPopupMenu},
  props: {
    models: {type: Array, required: true},
    selectedModelId: {type: Number, default: null},
    disabled: {type: Boolean, default: false},
  },
  emits: ["update:selectedModelId"],
  computed: {
    selectedModelName() {
      const model = this.models.find(item => Number(item.id) === this.selectedModelId);
      return model ? model.name : this.$t("ai.models.selectModel");
    },
  },
};
</script>

<style scoped>
.composer-model {
  max-width: 220px;
}
</style>
