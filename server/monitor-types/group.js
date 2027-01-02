const { UP, PENDING, DOWN, MAINTENANCE } = require("../../src/util");
const { MonitorType } = require("./monitor-type");
const Monitor = require("../model/monitor");

class GroupMonitorType extends MonitorType {
    name = "group";
    allowCustomStatus = true;

    /**
     * @inheritdoc
     */
    async check(monitor, heartbeat, _server) {
        const children = await Monitor.getChildren(monitor.id);

        if (children.length === 0) {
            // Set status pending if group is empty
            heartbeat.status = PENDING;
            heartbeat.msg = "Group empty";
            return;
        }

        const anyChildUp = monitor.getConfigValue("groupMode", "all") === "any";
        let upCount = 0;
        let activeCount = 0;
        let maintenanceCount = 0;
        const downChildren = [];
        const pendingChildren = [];

        for (const child of children) {
            if (!child.active) {
                // Ignore inactive (=paused) children
                continue;
            }

            activeCount++;
            const label = child.name || `#${child.id}`;
            const status = (await Monitor.getPreviousHeartbeat(child.id))?.status ?? PENDING;

            if (status === UP) {
                upCount++;
            } else if (status === DOWN) {
                downChildren.push(label);
            } else if (status === PENDING) {
                pendingChildren.push(label);
            } else if (status === MAINTENANCE) {
                // Maintenance does not block a decision based on the other children.
                maintenanceCount++;
            }
        }

        if (anyChildUp && activeCount === maintenanceCount) {
            heartbeat.status = PENDING;
            heartbeat.msg =
                activeCount === 0 ? "No active child monitors" : "All active child monitors under maintenance";
            return;
        }

        if (anyChildUp ? upCount > 0 : downChildren.length === 0 && pendingChildren.length === 0) {
            heartbeat.status = UP;
            heartbeat.msg = anyChildUp
                ? `${upCount} of ${activeCount} active child monitors up`
                : "All children up and running";
            return;
        }

        if (pendingChildren.length > 0 && (anyChildUp || downChildren.length === 0)) {
            heartbeat.status = PENDING;
            heartbeat.msg = anyChildUp
                ? `Awaiting child monitors: ${pendingChildren.join(", ")}`
                : `Pending child monitors: ${pendingChildren.join(", ")}`;
            return;
        }

        let message = `Child monitors down: ${downChildren.join(", ")}`;

        if (pendingChildren.length > 0) {
            message += `; pending: ${pendingChildren.join(", ")}`;
        }

        // Throw to leverage the generic retry handling and notification flow
        throw new Error(message);
    }
}

module.exports = {
    GroupMonitorType,
};
