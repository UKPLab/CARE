"use strict";

/**
 * Links of the page footer (AppFooter.vue) as one setting: `{links, icons}` with up to 5
 * `{title, url, icon}` links and the admin's uploaded icons.
 * The default is the footer that was hard-coded until now. Format and checks:
 * backend/utils/helper/footerLinks.js.
 *
 * @author Andrii Nikitin
 */
const KEY = "app.footer.links";

const DEFAULT_LINKS = [
    {title: "Discord", url: "https://care.ukp.informatik.tu-darmstadt.de/discord", icon: "bi:discord"},
    {title: "GitHub", url: "https://github.com/UKPLab/CARE", icon: "bi:github"},
    {title: "Documentation", url: "https://ukplab.github.io/CARE/main/", icon: "care:docs"},
    {title: "Website", url: "https://care.ukp.informatik.tu-darmstadt.de/", icon: "bi:globe2"},
];

module.exports = {
    async up(queryInterface) {
        const now = new Date();
        await queryInterface.bulkInsert("setting", [{
            key: KEY,
            value: JSON.stringify({links: DEFAULT_LINKS, icons: []}),
            type: "footerLinks",
            description: "Icons with links at the bottom of the home page and the login pages (at most 5). Each link has a title, an address and an icon: a Bootstrap icon or an uploaded image.",
            displayName: "Footer links",
            displayGroup: "Interface",
            displaySubsection: "Footer",
            onlyAdmin: false,
            allowUserOverride: false,
            showInWizard: false,
            deleted: false,
            createdAt: now,
            updatedAt: now,
        }]);
    },
    async down(queryInterface) {
        await queryInterface.bulkDelete("setting", {key: KEY});
    },
};
