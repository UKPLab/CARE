# CARE Changelog

## [Unreleased]

### Added

#### Studies and templates

- Review sessions in a dedicated dashboard and open My Sessions with the corresponding view permission. ([#164](https://github.com/UKPLab/CARE/pull/164), [#313](https://github.com/UKPLab/CARE/pull/313), [#389](https://github.com/UKPLab/CARE/pull/389))
- Close a selected set of studies in one operation. ([#261](https://github.com/UKPLab/CARE/pull/261))
- Edit saved study templates and transfer workflows, study templates, tags, configurations, and other templates through the import and export dialogs. ([#181](https://github.com/UKPLab/CARE/pull/181), [#370](https://github.com/UKPLab/CARE/pull/370), [#397](https://github.com/UKPLab/CARE/pull/397))
- Compare the current step with earlier material side by side or in a vertical split. Open previous steps in read-only sidebar tabs without leaving the current step. ([#464](https://github.com/UKPLab/CARE/pull/464))
- Preview prompt templates with example values and restrict placeholders to a word or page range. ([#237](https://github.com/UKPLab/CARE/pull/237), [#384](https://github.com/UKPLab/CARE/pull/384))
- Select documents and submissions when mapping inputs for study templates. ([#496](https://github.com/UKPLab/CARE/pull/496))

#### Assignments and submissions

- Manage assignments separately from submissions. Share assignments with users or roles, filter by user, and review closed assignments. ([#142](https://github.com/UKPLab/CARE/pull/142))
- Create single and bulk assignments using the same steps. Narrow the submission list by source assignment or submitter role. ([#247](https://github.com/UKPLab/CARE/pull/247), [#492](https://github.com/UKPLab/CARE/pull/492), [#494](https://github.com/UKPLab/CARE/pull/494))
- Show a custom warning to participants before they submit an assignment. ([#344](https://github.com/UKPLab/CARE/pull/344))
- Notify assignment owners about uploads and send submitters a confirmation using separate email templates. ([#152](https://github.com/UKPLab/CARE/pull/152), [#229](https://github.com/UKPLab/CARE/pull/229))
- Import document metadata from CSV, map identifiers to existing records, and review parsing errors. Document copies retain their metadata. ([#184](https://github.com/UKPLab/CARE/pull/184))
- Administrators can replace document files and replace submissions after an assignment closes. CARE adds the new files before removing the previous submission. ([#339](https://github.com/UKPLab/CARE/pull/339), [#603](https://github.com/UKPLab/CARE/pull/603))

#### Grading and annotation

- Navigate rubric criteria and annotation cards with the keyboard. Use Escape to cancel a comment without leaving the annotation. ([#378](https://github.com/UKPLab/CARE/pull/378), [#395](https://github.com/UKPLab/CARE/pull/395))
- Open the assessment tab by default on annotation steps and warn graders about incomplete assessments before they advance or finish. ([#441](https://github.com/UKPLab/CARE/pull/441))
- Locate annotations using markers beside the PDF scrollbar, including on pages that have not rendered yet. ([#404](https://github.com/UKPLab/CARE/pull/404))
- Download annotated PDFs with document metadata, tag-colored highlights, and the correct author for each comment. ([#486](https://github.com/UKPLab/CARE/pull/486), [#524](https://github.com/UKPLab/CARE/pull/524))
- Export grades with assessment configuration and publish scores to Moodle. Both export paths retain zero grades. ([#238](https://github.com/UKPLab/CARE/pull/238), [#376](https://github.com/UKPLab/CARE/pull/376))
- Grade dialogue steps against a rubric with optional AI pre-assessment. Grading handles dialogues that have not started or lack a plan. ([#588](https://github.com/UKPLab/CARE/pull/588))

#### AI models and assistants

- Configure credentials, test models, and share models with users or roles. AI requests use the LiteLLM RPC service. ([#158](https://github.com/UKPLab/CARE/pull/158), [#195](https://github.com/UKPLab/CARE/pull/195), [#239](https://github.com/UKPLab/CARE/pull/239))
- Create AI hooks that combine a prompt template with a prioritized list of fallback models and return text or JSON. ([#237](https://github.com/UKPLab/CARE/pull/237), [#240](https://github.com/UKPLab/CARE/pull/240))
- Set and reset spending limits for models, hooks, studies, and steps. Apply limits per user or session and account for role-based sharing. ([#222](https://github.com/UKPLab/CARE/pull/222), [#271](https://github.com/UKPLab/CARE/pull/271))
- Inspect request status, token counts, and costs in the AI Log. ([#195](https://github.com/UKPLab/CARE/pull/195), [#239](https://github.com/UKPLab/CARE/pull/239))
- Add an AI chat or guided dialogue to a study. CARE saves conversation context and tracks dialogue progress so participants can resume interrupted sessions. ([#407](https://github.com/UKPLab/CARE/pull/407), [#514](https://github.com/UKPLab/CARE/pull/514))
- Send the study session identifier with AI requests and keep the selected context fixed once a conversation starts. ([#407](https://github.com/UKPLab/CARE/pull/407), [#563](https://github.com/UKPLab/CARE/pull/563))
- Scroll through recent chats, jump to the latest message, and see a single long-conversation notice above the input. ([#587](https://github.com/UKPLab/CARE/pull/587), [#592](https://github.com/UKPLab/CARE/pull/592), [#605](https://github.com/UKPLab/CARE/pull/605))

#### Automation and administration

- Run actions when submissions are uploaded or replaced. Configure email notifications or AI preprocessing with input mappings. ([#258](https://github.com/UKPLab/CARE/pull/258))
- Search trigger logs, inspect individual attempts, and apply actions to compatible jobs in bulk. Rerunning a completed job reuses its log entry. ([#593](https://github.com/UKPLab/CARE/pull/593))
- Set up the first administrator, registration, outgoing mail, and Moodle through the first-run wizard. Send a test email before completing setup. ([#173](https://github.com/UKPLab/CARE/pull/173), [#314](https://github.com/UKPLab/CARE/pull/314))
- Monitor active users and connection changes from the administrator dashboard. ([#189](https://github.com/UKPLab/CARE/pull/189))
- Map Moodle roles to CARE roles, assign non-administrator roles during bulk user creation, and see new users immediately after import. ([#345](https://github.com/UKPLab/CARE/pull/345), [#296](https://github.com/UKPLab/CARE/pull/296))
- Report problems from any page with recent diagnostics and attachments. Administrators can export reports as CSV together with attached files. ([#545](https://github.com/UKPLab/CARE/pull/545))
- Administrators can enable a prompt inviting participants to star CARE on GitHub after finishing a study. ([#544](https://github.com/UKPLab/CARE/pull/544))

#### Research data and diagnostics

- Generate aliases in document, study, and user behaviour exports. Apply the same aliases inside supported ZIP submissions and filter document data by consent. ([#320](https://github.com/UKPLab/CARE/pull/320))
- Create consent-aware database and file exports with pseudonymized usernames using the anonymization tools. ([#191](https://github.com/UKPLab/CARE/pull/191))
- Record the current study session and step with interaction events. Track when the browser loses focus and how long the participant stays away, ignoring duplicate focus events in Safari. ([#500](https://github.com/UKPLab/CARE/pull/500), [#515](https://github.com/UKPLab/CARE/pull/515), [#561](https://github.com/UKPLab/CARE/pull/561))
- Record initial PDF page visibility, viewer height during scrolling, and the text pasted into dialogue steps. ([#518](https://github.com/UKPLab/CARE/pull/518), [#569](https://github.com/UKPLab/CARE/pull/569), [#568](https://github.com/UKPLab/CARE/pull/568))
- Record socket traffic for selected participants, inspect timing and event order, trim traces, and import or export recordings as JSON. Replay recordings directly from files. ([#200](https://github.com/UKPLab/CARE/pull/200))
- Review failed and unanswered requests in replay reports alongside connection pool, event loop, and open file statistics. Ramp tests retain the report if the server disconnects. ([#517](https://github.com/UKPLab/CARE/pull/517))

### Changed

#### Interface and navigation

- Choose English, German, or French in Preferences. CARE remembers the interface language separately from the language of email and document templates. ([#209](https://github.com/UKPLab/CARE/pull/209), [#408](https://github.com/UKPLab/CARE/pull/408))
- Switch to dark mode, preview or reset the accent color, and read badges, controls, and assessment panels with improved contrast. ([#336](https://github.com/UKPLab/CARE/pull/336), [#466](https://github.com/UKPLab/CARE/pull/466))
- Switch dashboard lists using tabs and return to the previous dashboard with Back. ([#301](https://github.com/UKPLab/CARE/pull/301), [#443](https://github.com/UKPLab/CARE/pull/443), [#445](https://github.com/UKPLab/CARE/pull/445))
- Move Settings to the end of the navigation menu and remove the study coordinator shortcut from Documents and the copy button from the session view. ([#315](https://github.com/UKPLab/CARE/pull/315), [#438](https://github.com/UKPLab/CARE/pull/438), [#468](https://github.com/UKPLab/CARE/pull/468))
- Load study results in pages from the server, hide pagination on a single page, and show scrollbars only when content overflows. ([#381](https://github.com/UKPLab/CARE/pull/381), [#435](https://github.com/UKPLab/CARE/pull/435), [#497](https://github.com/UKPLab/CARE/pull/497))
- Keep the current wizard step visible while scrolling and show tooltips for form help and annotation controls. ([#245](https://github.com/UKPLab/CARE/pull/245), [#341](https://github.com/UKPLab/CARE/pull/341), [#365](https://github.com/UKPLab/CARE/pull/365))
- Clarify German assignment headings, standardize submission dates, and remove the group ID column from assignment creation. ([#433](https://github.com/UKPLab/CARE/pull/433), [#460](https://github.com/UKPLab/CARE/pull/460), [#392](https://github.com/UKPLab/CARE/pull/392))
- Align the English and German exposé assessment and feedback templates with the published criteria, revise the English anchor label, and show the overall score in green. ([#234](https://github.com/UKPLab/CARE/pull/234), [#452](https://github.com/UKPLab/CARE/pull/452), [#474](https://github.com/UKPLab/CARE/pull/474))

#### Assignments and the document viewer

- Default new assignments to zero revisions. Distinguish unlimited revisions from zero and explain when a participant reaches the limit. ([#319](https://github.com/UKPLab/CARE/pull/319), [#324](https://github.com/UKPLab/CARE/pull/324), [#453](https://github.com/UKPLab/CARE/pull/453))
- Reject studies and assignments that start at or after their end time. Date pickers configured to disallow past dates also check typed values. ([#375](https://github.com/UKPLab/CARE/pull/375), [#393](https://github.com/UKPLab/CARE/pull/393))
- Prevent participants from replacing or deleting submissions past the deadline and protect submission files from deletion through Documents. ([#429](https://github.com/UKPLab/CARE/pull/429), [#388](https://github.com/UKPLab/CARE/pull/388))
- Refit PDF pages when the sidebar changes width, allow successive zoom changes, and hide the sidebar toggle when empty. Resizing within the same screen layout preserves the sidebar state. ([#436](https://github.com/UKPLab/CARE/pull/436), [#426](https://github.com/UKPLab/CARE/pull/426), [#479](https://github.com/UKPLab/CARE/pull/479), [#462](https://github.com/UKPLab/CARE/pull/462))

### Fixed

#### Studies, assignments, and exports

- Restore study steps when importing saved study templates. ([#370](https://github.com/UKPLab/CARE/pull/370))
- Preserve saved template content during export and import, include prompt templates, and report language mismatches. ([#385](https://github.com/UKPLab/CARE/pull/385))
- Prevent overlapping study starts, fix indefinite loading after resuming a session, and hide Finish controls once a session ends. ([#519](https://github.com/UKPLab/CARE/pull/519), [#482](https://github.com/UKPLab/CARE/pull/482), [#430](https://github.com/UKPLab/CARE/pull/430))
- Size the session dialog to the available sessions, reset the wizard scroll position on opening, and correct unexpected slider movement. ([#373](https://github.com/UKPLab/CARE/pull/373), [#399](https://github.com/UKPLab/CARE/pull/399))
- Report bulk creation failures, preserve the parent study when copying assignments, and resolve source placeholders in revision workflows. ([#319](https://github.com/UKPLab/CARE/pull/319), [#324](https://github.com/UKPLab/CARE/pull/324), [#469](https://github.com/UKPLab/CARE/pull/469))
- Include columns from all grade rows in CSV headers, retain eligible AI grades, and keep selected workflows when export options refresh. ([#320](https://github.com/UKPLab/CARE/pull/320))
- Keep later study steps in exports when an intermediate step was deleted, omit deleted documents, and guard against circular step references. ([#320](https://github.com/UKPLab/CARE/pull/320))
- Warn before leaving a template with missing required placeholders, discard invalid drafts, and prevent incomplete email templates from being published or assigned. ([#235](https://github.com/UKPLab/CARE/pull/235))

#### Documents and forms

- Queue document saves alongside edits, flush pending edits before closing, and keep a separate Quill instance for each open editor. ([#235](https://github.com/UKPLab/CARE/pull/235), [#554](https://github.com/UKPLab/CARE/pull/554), [#556](https://github.com/UKPLab/CARE/pull/556))
- Restore PDF text selection at the correct scale, remove ghost text during search, and load uploaded PDF data in the format the viewer expects. ([#326](https://github.com/UKPLab/CARE/pull/326), [#402](https://github.com/UKPLab/CARE/pull/402), [#424](https://github.com/UKPLab/CARE/pull/424))
- Clear highlights when annotations collapse and start the editor with the sidebar closed when no tab is active. ([#481](https://github.com/UKPLab/CARE/pull/481), [#327](https://github.com/UKPLab/CARE/pull/327))
- Keep filter menus visible in scrolling tables, hide filters on empty tables, and retain row selection by ID when data refreshes. ([#180](https://github.com/UKPLab/CARE/pull/180), [#459](https://github.com/UKPLab/CARE/pull/459), [#242](https://github.com/UKPLab/CARE/pull/242))
- Wait for modal transitions to finish before cleanup and prevent Enter from reloading a form. ([#300](https://github.com/UKPLab/CARE/pull/300), [#477](https://github.com/UKPLab/CARE/pull/477), [#519](https://github.com/UKPLab/CARE/pull/519))
- Restore public rows in automatically generated tables and exclude deleted document metadata. ([#254](https://github.com/UKPLab/CARE/pull/254), [#328](https://github.com/UKPLab/CARE/pull/328))

#### Accounts and data collection

- Remove the duplicate role management button, save role-only edits, and refresh cached user details after role changes. ([#243](https://github.com/UKPLab/CARE/pull/243), [#262](https://github.com/UKPLab/CARE/pull/262), [#287](https://github.com/UKPLab/CARE/pull/287), [#332](https://github.com/UKPLab/CARE/pull/332))
- Apply uniqueness checks to active accounts so deleted users no longer block reuse of their identifiers. ([#309](https://github.com/UKPLab/CARE/pull/309))
- Apply consent changes across open connections without another login. Save infrequent statistics promptly and attach the browser timestamp to each event. ([#454](https://github.com/UKPLab/CARE/pull/454), [#559](https://github.com/UKPLab/CARE/pull/559))
- Handle unknown subscription IDs, wait for pending socket operations, and prevent the logger from exhausting available file handles. ([#246](https://github.com/UKPLab/CARE/pull/246), [#249](https://github.com/UKPLab/CARE/pull/249), [#531](https://github.com/UKPLab/CARE/pull/531))

### Security

- Read the session secret from the `SESSION_SECRET` environment variable instead of embedding it in server code. ([#246](https://github.com/UKPLab/CARE/pull/246))
- Restrict user detail updates, email template management, and Moodle password publication to administrators. Check permissions before returning user information. ([#260](https://github.com/UKPLab/CARE/pull/260), [#334](https://github.com/UKPLab/CARE/pull/334), [#437](https://github.com/UKPLab/CARE/pull/437))
- Enforce ownership on study sessions and assignment shares, keep shared rows read-only, and refresh active sessions when role permissions change. ([#367](https://github.com/UKPLab/CARE/pull/367), [#382](https://github.com/UKPLab/CARE/pull/382), [#549](https://github.com/UKPLab/CARE/pull/549))
- Apply read filters to table subscriptions. Column permissions no longer grant write access to a whole row, and deleted rows cannot be edited. ([#367](https://github.com/UKPLab/CARE/pull/367), [#437](https://github.com/UKPLab/CARE/pull/437))
- Check upload permissions and ownership. Verify document access before returning comments or annotations and before reading or saving document data. ([#475](https://github.com/UKPLab/CARE/pull/475), [#552](https://github.com/UKPLab/CARE/pull/552), [#566](https://github.com/UKPLab/CARE/pull/566), [#584](https://github.com/UKPLab/CARE/pull/584))
- Check document access before returning annotated PDFs and omit notes from open studies when embedding PDFs. ([#437](https://github.com/UKPLab/CARE/pull/437), [#486](https://github.com/UKPLab/CARE/pull/486))
- Patch vulnerable dependencies, sanitize Quill HTML before project export, and add npm supply chain protections. ([#547](https://github.com/UKPLab/CARE/pull/547), [#558](https://github.com/UKPLab/CARE/pull/558))

### Developer and deployment changes

- Add database migrations for assignments and sharing, document metadata, AI credentials and usage, budgets, hooks, and trigger queues. ([#142](https://github.com/UKPLab/CARE/pull/142), [#184](https://github.com/UKPLab/CARE/pull/184), [#193](https://github.com/UKPLab/CARE/pull/193), [#222](https://github.com/UKPLab/CARE/pull/222), [#240](https://github.com/UKPLab/CARE/pull/240), [#258](https://github.com/UKPLab/CARE/pull/258))
- Mark setup complete on existing installations during migration so the first-run wizard preserves existing administrators. ([#277](https://github.com/UKPLab/CARE/pull/277), [#314](https://github.com/UKPLab/CARE/pull/314))
- Align RPC hostnames and ports with Docker and configure the LiteLLM request timeout through `rpc.litellm.timeout`. The default is five minutes. ([#298](https://github.com/UKPLab/CARE/pull/298), [#595](https://github.com/UKPLab/CARE/pull/595))
- Restart the development backend automatically with nodemon, rebuild the development stack with `make docker-recompose`, and run setup explicitly with `make dev-backend-wizard`. ([#199](https://github.com/UKPLab/CARE/pull/199), [#231](https://github.com/UKPLab/CARE/pull/231), [#232](https://github.com/UKPLab/CARE/pull/232), [#233](https://github.com/UKPLab/CARE/pull/233))
- Exclude logs, backups, and nested dependencies from Docker builds. Install shared modules in Make targets and supply lockfiles for CI. ([#294](https://github.com/UKPLab/CARE/pull/294), [#321](https://github.com/UKPLab/CARE/pull/321), [#316](https://github.com/UKPLab/CARE/pull/316), [#317](https://github.com/UKPLab/CARE/pull/317))
- Standardize button and modal controls, split large dashboard and editor components, and add Vue lint rules for button groups and file length. ([#185](https://github.com/UKPLab/CARE/pull/185), [#255](https://github.com/UKPLab/CARE/pull/255), [#257](https://github.com/UKPLab/CARE/pull/257), [#401](https://github.com/UKPLab/CARE/pull/401), [#431](https://github.com/UKPLab/CARE/pull/431))
- Reorganize backend authentication helpers, share dashboard list components, and exclude locally installed AI skills from Git. ([#265](https://github.com/UKPLab/CARE/pull/265), [#301](https://github.com/UKPLab/CARE/pull/301), [#546](https://github.com/UKPLab/CARE/pull/546))
- Check translation keys and untranslated interface strings in CI and fix lint errors across the frontend. ([#348](https://github.com/UKPLab/CARE/pull/348), [#210](https://github.com/UKPLab/CARE/pull/210), [#540](https://github.com/UKPLab/CARE/pull/540))
- Run frontend, backend, and shared module unit tests together. Correct the editor conversion fixtures and reset the test database explicitly before backend tests. ([#259](https://github.com/UKPLab/CARE/pull/259), [#534](https://github.com/UKPLab/CARE/pull/534), [#582](https://github.com/UKPLab/CARE/pull/582))
- Automate weekly minor and patch updates and quarterly major updates. Run CI on dependency bot PRs and skip Docker Hub login for fork PRs. ([#325](https://github.com/UKPLab/CARE/pull/325), [#338](https://github.com/UKPLab/CARE/pull/338), [#343](https://github.com/UKPLab/CARE/pull/343), [#512](https://github.com/UKPLab/CARE/pull/512), [#594](https://github.com/UKPLab/CARE/pull/594))
- Upgrade PDF.js to version 6, Vite to version 8, and js-yaml to version 5. ([#410](https://github.com/UKPLab/CARE/pull/410))
- Update application dependencies, including Axios, Nodemailer, and the PostgreSQL client. ([#350](https://github.com/UKPLab/CARE/pull/350), [#363](https://github.com/UKPLab/CARE/pull/363), [#368](https://github.com/UKPLab/CARE/pull/368), [#380](https://github.com/UKPLab/CARE/pull/380), [#406](https://github.com/UKPLab/CARE/pull/406), [#422](https://github.com/UKPLab/CARE/pull/422), [#447](https://github.com/UKPLab/CARE/pull/447), [#463](https://github.com/UKPLab/CARE/pull/463))
- Update frontend and development dependencies, including Vue Router, Chart.js, and ESLint. ([#485](https://github.com/UKPLab/CARE/pull/485), [#501](https://github.com/UKPLab/CARE/pull/501), [#528](https://github.com/UKPLab/CARE/pull/528), [#536](https://github.com/UKPLab/CARE/pull/536), [#557](https://github.com/UKPLab/CARE/pull/557), [#577](https://github.com/UKPLab/CARE/pull/577))
- Add a contributor guide and study workflow diagrams, update researcher and setup instructions, and correct the YAML skill example. ([#499](https://github.com/UKPLab/CARE/pull/499), [#208](https://github.com/UKPLab/CARE/pull/208), [#490](https://github.com/UKPLab/CARE/pull/490), [#521](https://github.com/UKPLab/CARE/pull/521))
- Install shared dependencies before building the frontend, use Debian Bookworm for the documentation image, and load PDF search styling at runtime for Vite 8. ([179cf076f](https://github.com/UKPLab/CARE/commit/179cf076f99e9c3a98b5d02d8407a68e5d35b0be), [0518612bf](https://github.com/UKPLab/CARE/commit/0518612bf53dec6b70eb3d9eabc403efc08a5a9d), [089aae49a](https://github.com/UKPLab/CARE/commit/089aae49ab513d0dfe91e1b6ce5dd41ec5f401e0))
- Reorganize user stories and update their entry points. ([5ceeacd0e](https://github.com/UKPLab/CARE/commit/5ceeacd0e06e7a7cbf024b62889c098262093891), [d5415671f](https://github.com/UKPLab/CARE/commit/d5415671ff5c760e8cc5f1e42293b09f6d5f2ac3))

---

## [Unreleased] - 2025-11-07

### Added
- Queue-based document editing system to prevent race conditions during concurrent edits
- Submission workflow for peer review with copying and group assignment
- NLP skill application for document preprocessing and analysis
- Configurable sidebar with collapsible tabs (Annotations, Configurator, History) and automatic dropdown menu for overflow buttons

### Changed
- Frontend class structure improved for maintainability
- Preprocessing views enhanced with better progress tracking
- Document type support extended to include ZIP files for LaTeX submissions

### Fixed
- Data consistency issues in high-concurrency document editing
- NLP modal data loading after closure
- Preprocessed data validation logic
- Submission import transaction errors 
- Tagset annotation workflow bugs 
- Configuration wizard now correctly saves steps when user navigates backward

### Known Issues
- Document edit updates require page refresh to display 
- NLP response loading delay on editor initial load 

---

## [1.10.0] - 2025-10-01

### Added
- Comprehensive documentation covering API design, database schema, and workflow setup for developers 
- Socket.io communication schema documentation with implementation examples
- Database hooks and transaction usage documentation
- Editor integration guide for real-time collaborative editing features
- System analytics scheduler for performance monitoring and query optimization
- Configurable statistics batching to mitigate operation timeouts 

### Changed
- Improved date/time display in history (short format for same dates, full datetime for different dates) 
- Reduced database write amplification through bulk operations
- Enhanced logging with caller metadata (function name, file path, line number) 

### Fixed
- Broker reconnection handling and skill display issues 
- Duplicate skill display when broker disconnects and reconnects 
- HTML/MODAL document creation error ("annotations is not defined") 
- NLP service error event handling for graceful service degradation 

---

## [1.9.0] - 2025-08-18

### Added
- Admin controls for project visibility and user access management 
- Password reset feature with email verification for account recovery 
- NLP skill debugging interface in admin panel for service troubleshooting
- Broker online status indicator showing real-time service availability 
- Configuration management table for storing project-specific settings 
- Order column in document edits database to prevent timestamp collision issues 
- Queue-based document editing system to serialize concurrent edits safely 
- Submission dashboard with import and publishing workflow features
- NLP preprocessing with skill application for document analysis 
- Configurable sidebar with Bootstrap tabs for better UI/UX 

### Changed
- User rights retrieval optimized for application performance 
- Sidebar redesigned with Bootstrap navigation tabs 
- Reduced write amplification through statistics batching 
- Frontend class structure reorganized for maintainability
- Preprocessing views improved with better user feedback 

### Fixed
- Skills display after broker reconnection and service restart 
- Moodle password field mapping for correct credential synchronization 
- Submission import transaction handling ("current transaction is aborted") 
- Guest role sidebar visibility and permission restrictions 
- Text input selection and deselection behavior 
- Admin password reset functionality 

### Security
- Enhanced password reset flow with secure admin bypass for user account management

---

## [1.8.0] - 2025-02-17

### Added
- Comment voting system allowing users to upvote helpful peer feedback 
- Session review links publishing to Moodle for student access 
- Review list export functionality for data analysis and reporting 
- Editor version history with document comparison and restoration capabilities 
- Dynamic Moodle assignment selection via API for flexible integration 
- Review workflow with NLP service integration for processing 
- Workflow configuration storage for managing workflow state
- Chart visualization using Chart.js for workflow analysis results 

### Changed
- Username generation switched from Marvel characters to animal names (copyright compliance)
- User roles now properly save in admin UI without requiring page reload 
- User list now searchable with enhanced filtering capabilities 
- Study workflow wrap-up functionality completed for workflow closure 
- Project database structure updated with proper relationship definitions 
- Filter types expanded to include "greater than" and "less than" operators 

### Fixed
- User role synchronization across all application features 
- Study workflow display issues in coordinator view 
- Moodle password field mapping for bulk user import 
- Stepper component reset after Moodle import completion 
- Moodle bulk user import error handling with user-friendly feedback 
- Duplicate email display and conflict resolution 
- Teacher role assignment during automated imports 

---

## [1.7.0] - 2024-12-10

### Added
- Individual study assignment creation modal with step-by-step configuration 
- Reviewer management interface for editing existing peer review assignments 
- Anonymized peer review mode (displays "Anonymous" instead of reviewer names) 
- Moodle review link generation and automatic upload to assignments 
- Active Sessions dashboard for monitoring real-time study submission progress 
- Student interface for viewing and starting available assignments 
- Teaching assistant workflows with individual assignment number control per instructor 
- Complete study workflow implementation with Moodle integration 
- Study templates for creating and reusing workflow configurations
- Multi-step study coordinator with role-based workflow choices 

### Changed
- Study visibility: users now see only their own created studies 
- Teacher role permissions expanded for assignment management 
- All user roles sent from backend instead of hard-coded values 
- Workflow selection removed from initial dashboard load for performance 

### Fixed
- Study workflow navigation issues and step transitions 
- Mentor access control for viewing other users' study sessions
- Moodle duplicate email conflict handling with proper error messages 
- Active user display during study closure and finalization 

### Known Issues
- Editor documents not automatically updated per workflow steps 

---

## [1.6.0] - 2024-10-27

### Added
- Moodle LMS API integration for user and submission management across platforms 
- Bulk user creation from CSV with step-by-step validation dialog 
- Bulk user import directly from Moodle course enrollment and assignment data 
- Review Documents dashboard for comprehensive submission file management 
- Bulk student submission import from Moodle assignments 
- CARE login credentials automatic upload to Moodle for student onboarding 
- Bulk peer review assignment creation with 4-step configuration wizard 
- Copy/paste action tracking in editor for user behavior analysis 

### Changed
- Moodle connection details stored as default settings for easy reuse

### Fixed
- Moodle bulk user import error handling with user-friendly feedback 
- Duplicate email display and conflict resolution on frontend 
- CSV credential download after successful user import 
- Teacher role assignment during automated imports 

### Known Issues
- Username generation uses copyrighted character names (scheduled for replacement) 
- Sensitive data column encryption not yet implemented 

---

## [1.5.0] - 2024-09-06

### Added
- Role-based access control (RBAC) with four user roles (Admin, Teacher, Mentor, Student) and granular permissions 
- Teacher dashboard for student-mentor matching and management 
- Rich text editor (Quill.js) with real-time WebSocket collaboration for documents 
- Remote Procedure Call (RPC) infrastructure for executing resource-intensive code in isolated Docker containers 
- User interaction logging system for tracking behavior and generating analytics 
- Consent modal for behavioral data collection opt-in on user first login 
- Delta persistence to disk for improved editor performance and reduced database load
- Search functionality with full-text search support 
- PDF document search integrated with viewer 
- Chat interface with message sending/receiving and bot responses 
- Question answering system integrated into chat using PDF content
- Survey/questionnaire administration dashboard 
- Questionnaire creation with file upload and storage 
- Questionnaire preview functionality before deployment 
- Questionnaire distribution and participant response collection 
- Results export in CSV and JSON formats for data analysis 

### Changed
- Delta format persistence moved to disk to reduce database load 
- Critical destructive actions now require user confirmation

### Fixed
- Login redirect now works correctly for direct study links without full reload 
- Admin user statistics table functionality restored
- Document access without requiring full page reload

### Known Issues
- Role changes require explicit page refresh to reflect in UI 
- Search detection limited to Ctrl+F or Cmd+F keyboard shortcuts 

### Security
- Backend validation enforces role-based permissions for all user actions 
- Behavioral data tracking requires explicit user consent

---

## [1.4.0] - 2024-03-03

### Added
- Chat interface with message sending, receiving, and bot responses 
- Question answering system integrated into chat 
- PDF content extraction and analysis for document-based Q&A 
- Survey/questionnaire administration dashboard for creating and managing surveys
- Questionnaire creation with file upload and database storage 
- Questionnaire preview functionality before distribution
- Questionnaire participant distribution and response collection 
- Results export in CSV and JSON formats 
- Instructional guide modal for questionnaire workflows
- Questionnaire management dashboard with CRUD operations 
- Full-text search functionality 
- PDF document search integrated with viewer 

### Changed
- Chat history and PDF context now sent together to backend for improved Q&A accuracy 

---

## [1.3.0] - 2023-12-03

### Added
- Sidebar component with button-based content selection and switching
- PDF rendering optimization for high-DPI displays (render at 2x size and shrink via CSS)

### Fixed
- PDF resolution issues on high-DPI displays (verified on non-Mac devices)

### Known Issues
- PDF resolution cannot be tested on Mac high-resolution displays
- Sidebar show/hide functionality planned for future release

---

## [1.2.0] - 2023-11-21

### Added
- Initial sidebar component infrastructure
- PDF resolution enhancement for improved display quality

---

## [1.1.0] - 2023-10-27

### Added
- Core PDF viewer functionality 
- Basic sidebar component for content organization
- Annotation system foundation for document markup

---

## [ACL-Release] - 2023-07-06

### Added
- Renaming documents is possible now via the basic form modal in dashboard.
- Input verification on forms (also checked by the backend); provide clear feedback.
- NLP Skill debugging in the admin interface.
- Message interface to specific models.
- Reading of configurations.
- Downloading and copying.
- Broker online status.
- Auto-tables feature: automatic publishing database tables in vuex store.
- Coordinators for basic forms from auto tables - described as a dictionary.
- Fetch plugin for auto tables in frontend components.
- Kill command for conveniently stopping dangling node processes (only unix).
- Linter integration.

### Changed
- Critical actions (like deletion etc.) now require confirmation by the user.
- Live updates on study participants: the host of a study can now view the status of studies in real time in the study dashboard.
- Services now describe themselves and hereby configure the vuex store dynamically.
- Documentation for running the tool locally on Windows.
- Refactored base components.
- Updated NLP service interface to work with the new broker message interface.
- All components that can be standardized now use base components in the dashboard.

### Fixed
- Redirect after login works; e.g. when receiving a study link, you can open, login and access the study directly.
- Admin user stats table works now.
- Accessing a new document without loading the whole page is possible now.

### Known Issues
- Tables that are too large overlap the website (overflow).
- NLP Bot replies are not forwarded to the collaborators (concerns summarization tasks).
- Saving an annotation card while adding a tag (not “committed” to a badge yet), the content is not saved.
- Disconnects during non-resumable studies cause that you cannot continue on that session and may lose the data/cannot continue. This should have an explicit mechanism: also for other situations this should be considered, but for studies this is especially important. Tested for connectivity disruptions of >10s. For disruptions of 1-2s this does not seem a problem.

### Future Steps
- Dealing with large tagsets.
- Document Access/Group Management.
- Supporting non-pdf documents.

---

## [Public-Release] - 2023-02-24

### Added
- Study Coordination It is possible to run a user study on a document. Various settings can be specified, such as the name, a description or a time limitation. Collaborative studies are also possible as well as an evaluation of the results.
- NLP Pipeline NLP functionality has been integrated as a service, currently with two examples, sentiment classification and summarization. Basic components are available to simplify integration.
- Documentation A complete documentation of the software is now available. This includes the installation, the extension as a developer and the usage as a researcher. This is supplemented by a documentation of the backend API.
- Sharing Documents It is now possible to share a document with other users via a link.
- Admin Area The admin area now supports setting preferences directly in the frontend, as well as viewing and downloading user statistics.
- Collaboration Collaboration in the annotation view is supported now. Thereby, editing is indicated and new annotations or comments are made available immediately to all document viewers when saving. It is also possible to reply to annotations and comments.
- Generic DB Methods The existing database methods were generalized in order to accelerate the development of the backend.
- Backend API Tests Extensive tests in the backend ensure the functionality of the API.
- Basic Frontend Components Predefined Frontent Component can be used to support faster and consistent implementations.
- Bootstrap Icons The use of icons was standardized, we supporting all available bootstrap icons by simple naming them.
- @Alias in Frontend The integration of new components can now be done via the basic path and the usage of the @resolving
- Broker Fallback Standardized configuration files can be included to emulate a fallback (default response), which enhances development when no broker is available.

### Changed
- Increasing usability in annotator
- The display and creation of PDF pages has been fundamentally redesigned to increase performance. At the same time, individual PDF pages are loaded dynamically, so that even very large PDF files (with many pages) are supported.
- Page information in annotation data
- In the annotation data the information about the current PDF page was added
- “make clean” also delete uploaded files

### Fixed
- Display username on annotation cards
- Admin Tabs in dashboard navigation are no longer displayed to normal users
- Fixed upload

### Known Issues
- When opening the website with a published link, it is necessary to manually call the link a second time after the actual login of the user (applies only to users not already logged in)
- Tables that are too large overlap the website (overflow)
- Admin user stats table selects rows that cannot be unselected in the stats table
- NLP Bot replies are not forwarded to the collaborators (concerns summarization tasks).

### Future Steps
- Adding confirmation modal before leaving a pages with drafts
- Dealing with large tagsets
- Document Access/Group Management
- Loading response on action events

---

## [0.1.2-alpha-dagstuhl] - 2022-10-21

### Added
- Export Function: In the documents view users can download all annotations that were created within their documents. The output is one CSV per document containing all annotations.
- In the annotator view, users can download all annotations present in the sidebar. Later on this will be updated to export exactly what’s seen in the sidebar.
- Dashboard: Now there is a top bar in the dashboard and all subsequent views. This top bar shows a home button if not in the dashboard home and it may show some buttons depending on the context. The top bar also offers access to the profile page, logout etc.
- There is a sidebar in the dashboard which loads the functionalities available to me. There is a default set of functionalities including: home, document overview, review overview and the tag management. The sidebar is collapsable.
- Tagsets: There is a tag management component, where users can create new tag sets, copy others, change existing ones and publish their tagsets to everyone. Users can select the tagset, which they want to use for their current annotations.
- Dynamic Component Loading: The dashboard now loads components dynamically from a settings configuration from the backend. Adding a new component hence means adding an entry to the database and providing the vue components for compilation. This is basically the gateway to the future integration of plugins; for now, it is very convenient to add new functionalities to the dashboard.
- Dynamic Route Loading: To support this, routes are now dynamically added on the dashboard. Components are also loaded dynamically. The dashboard sidebar loads the routes dynamically depending on the global and user settings.
- Dynamic Icon Loading: Icons have been introduced as individual components; a default icon is loaded in case of errors.
- Settings: The vuex store now contains the user settings and global settings, all necessary tags and the available tagsets.

### Changed
- Improved dashboard structure.
- Improved Adder and Sidebar components to load tag configurations from store.

### Fixed
- Fixed broken links on various buttons – now using proper routing.
- Fixed user names in the frontend: now user names instead of IDs are shown consistently.
- Fixed issue of highlights across pages – now users cannot select start and end points residing on different pages.

### Known Issues
- Export currently shows tag IDs instead of tag names (and IDs).
- Some convenience features for edge cases are missing: deleting a selected tagset, Pagination, filtering, ordering.
- When the tagset changes but annotations already exist in a document, the annotation cards allow users to remove and add the previously existing tag again while editing.
- Only one review process per document is possible. See previous release.
- Some icons are not bootstrap icons, they need to be fixed in the future.
- Overflowing of tables in the dashboard (e.g. documents).
- Loader.vue seems redundant with Loading.vue.
- User name is still not shown in the annotation card for newly created annotations; only on refresh.
- Loading icon missing for annotator sidebar when waiting for annotations from the server.
- Dashboard components themselves need revision – no admin sub view in home etc.
- Report generation in the approval view does not work.

### Future Steps
- Updating the export functionality to show tag names in addition to IDs.
- The annotator-based export should show the annotations in the order and filtering as seen in the sidebar to make this a you-see-is-what-you-get export.

---

## [0.1.1-alpha-cais] - 2022-08-24

### Added
- Reduced dashboard interface streamlined for CAIS
- Review process mechanism: Reviews of documents can be started, continued and submitted.
- Editor view: Editors of a paper can view a review in read-only mode and make acceptance decisions.
- Meta-review list: There is a list of pending meta-reviews in the dashboard of editors.
- Color-coded highlights: Highlights are now color coded according to the color of the first tag of an annotation.
- Report generation: A basic report consisting of a list of annotations structured by tags can be viewed by editors. The report is interactive and allows to switch between the PDF-Sidebar and the report view (in a modal).
- Document notes: Reviewers can add comments without anchors in the text now.
- Top bar: In the annotator view there is a topbar offering context-dependent functionalities.
- Admin dashboard: There is a basic admin dashboard parallel to the respective user dashboard. Admins can manage reviewing in this view.
- Usability: Added support for user feedback through bootstrap toasts.
- Automatic gitlab deployment pipeline
- Multiple environments supported depending on context (dev/production)
- Modals as vue template
- Detailed user statistics logging
- Logging into database

### Changed
- Revised highlighting mechanism (robust, compatible, efficient)

### Fixed
- Regular session updates through websocket to prevent expiration
- Fixed IP address of the postgres host to support Mac environments

### Known Issues
- User names are not correctly shown in the sidebar – either IDs on reload or not at all on new annotations
- Only one review workflow supported per document

### Future Steps
- Automatic unit tests for the backend
- Transferring the experimental NLP server coupling to work in production and serve several convenience features via a clearly defined API
- Review Process Workflow as a module/plugin
- Code Refactoring

---

## [0.1.0-alpha] - 2022-07-13

### Added
- Color-coded annotation tagging with drop-down
- Simplified and clean commenting interface
- Annotator top bar
- All data via websockets (except login) with easy vuex access
- DB migration management with sequelize
- Complete vue.js 3 implementation of the front-end (incl. PDF page rendering)
- Full vite-based development support
- No dependencies to hypothesis (i.e., updates)

### Changed
- Customized annotation sidebar
- Detailed logging of annotation creation in the database

### Fixed
- Fixed hypothesis-induced issue of same PDF uploads with synchronized annotations
- Automatic login into hypothesis obsolete and hereby fixed
- Database ports can be adapt freely now
- init.js replaced with DB migration management, reduced error handling

### Known Issues
- Easy highlighting vs. annotating (Adder; highlight functionality) not realized
- When not submitting an annotation but doing something new, we should have a default behavior: either discard or submit.
- Rendering of PDF pages on demand (when they become visible) is not possible.
- Communication over the websocket should update the session validity duration
- Synchronization of multiple views of the same paper page not realized
- Loading of documents with many annotation takes a lot of time (browser hangs sometimes)

---

## [Alpha] - 2022-06-09

### Added
- Login Management (i.e., Registration, Login, Guest login)
- Dashboard with Document Overview (i.e., List, Upload, Delete)
- PDF Viewer with Hypothesis Sidebar
- Automatic user login in Hypothesis
- Easy-to-use building scripts parameterized via .env-file
- Complete dockerization
- Basic architecture overview
- Basic documentation
- Streamlined building tools

### Changed
- — no previous release

### Fixed
- — no previous release

### Known Issues
- Multiple uploading of the same PDF files synchronizes annotations on all documents despite residing on different URLs
- No error handling and loading information in frontend
- Automatic login in hypothesis breaks after too many logins
- Database ports cannot be adapted during building; have to remains standard ports
- Error handling during initialization lacks details in outputs
- Production build does not work yet; login fails with an error.
- Production build port needs to be 3001, does not support 80

### Future Steps
- Replacing the hypothesis client through an individual vue component
- Updating error handling and information feedback in frontend
- Exchanging http-endpoints (on /api/..) by websocket messaging
- Initialization of the database with version management
- Automatic deployment
- Automatic testing

---

## [Vanilla-Prototype] - 2022-04-05

### Added
- The vanilla prototype version supports the simple integration of Hypothesis for annotating PDF files. PDFjs is used to view the PDF. No additional features are implemented.

### Purpose
- This version is intended to serve as a starting point to integrate additional features and enable bias free development.

### Additional Notes
- Both, the development as well as the production version are stable on a freshly installed Ubuntu 20.04 LTS.

---

## Glossary & Context

**Moodle**: Open-source learning management system for institutional course management. CARE integrates with Moodle to manage students, assignments, and submissions.

**NLP**: Natural Language Processing for document analysis and information extraction.

**WebSocket**: Real-time bidirectional communication protocol used for collaborative editing.

**Delta Format**: Compressed representation of document changes for efficient synchronization.

**RPC (Remote Procedure Call)**: Infrastructure for executing code in isolated environments (Docker containers) and retrieving results.

 

