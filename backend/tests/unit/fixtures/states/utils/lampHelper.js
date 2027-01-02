// Example only: a helper in another file that writes a lamp.
async function fixLamp(models, lampId, options) {
    return models["lamp"].updateById(lampId, {brokenAt: null}, options);
}
module.exports = {fixLamp};
