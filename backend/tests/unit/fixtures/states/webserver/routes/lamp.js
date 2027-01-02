// Example only: HTTP routes like CARE's.
module.exports = function (server) {
    server.app.post("/lamp/:lampId/switch", async (req, res) => {
        const {force} = req.body;
        if (req.query.mode === "night") return res.status(200).json({});
        return res.status(force ? 200 : 403).json({});
    });
    server.app.get("/lamp/list", async (req, res) => res.json([]));
};
