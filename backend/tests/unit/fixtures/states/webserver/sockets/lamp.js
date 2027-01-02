// Example only.
const {fixLamp} = require("../../utils/lampHelper.js");
const switches = new Map(); // memory in a module variable: counted per lamp

class LampSocket {
    async add(data, options) {
        return this.models["lamp"].add({on: false, boughtAt: Date.now(), color: data.color}, options);
    }
    async turnOn(data, options) {
        const lamp = await this.models["lamp"].getById(data.lampId);
        if (lamp.brokenAt) throw new Error("broken");
        if (!lamp.boughtAt) throw new Error("not bought");
        switches.set(data.lampId, (switches.get(data.lampId) ?? 0) + 1);
        return this.models["lamp"].updateById(data.lampId, {on: true}, options);
    }
    async turnOff({lampId}, options) {
        const lamp = await this.models["lamp"].getById(lampId);
        if (!lamp.on) throw new Error("already off");
        if (lamp.color === "gold") throw new Error("too precious"); // a text compared in code: color is a state
        if (lamp.size === this.models["lamp"].sizes.BIG) throw new Error("too big"); // a named constant
        return this.models["lamp"].updateById(lampId, {on: false}, options);
    }
    async smash(data, options) {
        return this.models["lamp"].updateById(data["lampId"], {brokenAt: Date.now(), dusty: true}, options);
    }
    async remove(data, options) {
        return this.models["lamp"].deleteById(data.lampId, options);
    }
    async throwAway(data, options) {
        return this.models["lamp"].deleteById(data.lampId, {...options, force: true});
    }
    async repair(data, options) {
        return fixLamp(this.models, data.lampId, options);
    }
    async list(data, options) {
        return this.models["lamp"].working(options);
    }
    async mood({level, ...rest}, options) {
        if (rest.mode === "party" && ["red", "blue"].includes(rest.color)) return this.models["lamp"].updateById(rest.lampId, {on: true}, options);
        switch (level) { case 2: return null; default: return null; }
    }
    async secret(data, options) {
        if (data?.override === "now") return this.models["lamp"].updateById(data.lampId, {on: true}, options);
        return null;
    }
    async paint(data, options) {
        return this.models["lamp"].updateById(data.lampId, {color: data.color}, options);
    }
    init() {
        this.createSocket("lampAdd", this.add, {}, true);
        this.createSocket("lampOn", this.turnOn, {}, true);
        this.createSocket("lampOff", this.turnOff, {}, true);
        this.createSocket("lampBreak", this.smash, {}, true);
        this.createSocket("lampRemove", this.remove, {}, true);
        this.createSocket("lampThrowAway", this.throwAway, {}, true);
        this.createSocket("lampRepair", this.repair, {}, true);
        this.createSocket("lampList", this.list, {}, false);
        this.createSocket("lampPaint", this.paint, {}, true);
        this.createSocket("lampMood", this.mood, {}, true);
        this.createSocket("lampSecret", this.secret, {}, true);
    }
}
module.exports = LampSocket;
