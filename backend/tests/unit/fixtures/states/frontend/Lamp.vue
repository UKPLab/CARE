<template><div/></template>
<script>
// Example only: how the frontend sends lamp events.
export default {
  methods: {
    paint(id) {
      this.$socket.emit("lampPaint", {lampId: id, color: "green", brush: {size: 2}});
    },
  },
};
</script>
