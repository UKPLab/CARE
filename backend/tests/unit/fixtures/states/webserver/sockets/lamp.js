// Example only.
const {fixLamp} = require("../../utils/lampHelper.js");

class LampSocket {
    async add(data, options) {
        return this.models["lamp"].add({on: false, boughtAt: Date.now(), color: data.color}, options);
    }
    async turnOn(data, options) {
        const lamp = await this.models["lamp"].getById(data.lampId);
        if (lamp.brokenAt) throw new Error("broken");
        if (!lamp.boughtAt) throw new Error("not bought");
        return this.models["lamp"].updateById(data.lampId, {on: true}, options);
    }
    async turnOff({lampId}, options) {
        const lamp = await this.models["lamp"].getById(lampId);
        if (!lamp.on) throw new Error("already off");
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
    }
}
module.exports = LampSocket;
