const Discord = require("./discord");

class Fluxer extends Discord {
    name = "fluxer";
    fieldPrefix = "fluxer";
    supportsThreads = false;
    supportsSuppressNotifications = false;
    includeEmbedTimestamp = false;
}

module.exports = Fluxer;
