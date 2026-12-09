Sharing Login Details
=====================

This guide explains how admins give users their CARE login: either their initial password or a link
to set their own password, shared through Moodle or by e-mail. It also covers resetting the password of
a single user.

.. note::

   Everything on this page needs admin rights. All actions are in the Dashboard under ``Users``.

Before You Start
----------------

- **Sharing via Moodle** needs Moodle API access, see :ref:`moodle_api_setup`, and a Moodle assignment
  that accepts feedback comments, see :ref:`assignment_config_moodle`. Only users with an external ID
  (users imported from Moodle) can be reached this way.
- **Sharing via E-Mail** needs the mail service to be turned on and configured (``system.mailService.*``
  in ``Settings``). Only users with an e-mail address can be reached this way.

What You Can Share
------------------

**Initial password (plain text)**
   The password CARE generated when the user was created. It works right away, but it is sent in
   plain text and stays readable in Moodle or in the user's inbox. It can only be shared for users that
   have a stored initial password (for example users created by an import).

**Link to set a password**
   A link the user opens to choose their own password. No password is sent. Each link has an expiry,
   and it stops working once it has been used or has expired. Creating a new link for a user makes
   their earlier link stop working. Until the user sets a new password, their current password keeps
   working.

   You choose how long the link is valid:

   - **A preset**: 1 hour, 1 day, 2 days (default), 3 days, 7 days, 14 days or 6 months. The time
     counts from the moment the link is shared. The message says, for example, "valid for 2 days".
   - **An exact date and time**: pick it under ``Or pick an exact expiry date``. It must be between
     1 hour and 6 months (180 days) from now. The message says, for example,
     "valid until 2026/12/24 18:30 (GMT+1)".

   Choosing a preset clears a picked date, and picking a date clears the preset. While a preset is
   selected, the date picker shows when it would end if you shared now.

.. tip::

   Prefer links over initial passwords: they are not readable by others, and they expire.

Share Login
-----------

``Users > Share Login`` opens a dialog with three steps.

**1. Select users**

1. Choose the method at the top: ``Share via Moodle`` or ``Share via E-Mail``.
   The table only lists users that can be reached that way.
2. Select the users. Use the column filters to narrow the list, for example:

   - ``External ID``: whether the user comes from Moodle (Moodle only)
   - ``Verified``: whether the user confirmed their e-mail address
   - ``Last Login``: choose ``Never`` to find users who have not logged in yet

**2. Options**

1. Under ``What to share``, choose ``Initial password (plain text)`` or ``Link to set a password``.
2. For a link, choose how long it is valid (see above).
3. For Moodle, fill in the course ID, API key and API URL, then click ``Refresh`` next to the
   assignment field and choose the assignment that will receive the login details as feedback.
   You can only continue with an assignment from this list.

**3. Confirm**

Check the summary: method, number of users, Moodle assignment, what is shared and the link's
expiry. When sharing initial passwords, a warning reminds you that they are sent in plain text.
Click ``Confirm and share``.

When it is done, CARE shows with how many users the login was shared, and lists every user it could
not reach together with the reason, for example: no e-mail address, no external ID, no stored initial
password, or sending failed. These users are skipped; everyone else still receives their login.

**What users receive**

- **Via Moodle**: a feedback comment on the chosen assignment with their username and either their
  initial password or the link and its validity.
- **Via E-Mail**: an e-mail with their username and either their initial password or the link and its
  validity.

After Importing Users from Moodle
---------------------------------

The last step of ``Users > Import via Moodle`` has a ``Share Login`` button. It opens Share Login at
step 2 for the users that the import just created, with the course, API key and API URL of the import
already filled in and the assignment list loaded. Choose what to share and the assignment, then
confirm as above.

Resetting the Password of One User
----------------------------------

In the ``Users`` table, click the reset password button (lock icon) in the user's row. Choose one of:

**Set a new password**
   Type a new password twice and click ``Confirm``. The new password replaces the old one right away.
   You need to pass it on to the user yourself.

**Create a link**
   1. Choose how long the link is valid (see above) and click ``Generate link``.
   2. The link is shown. Either click ``Copy`` and pass it on to the user yourself, or click
      ``Send by E-Mail`` to e-mail that same link to the user. The e-mail says until when the link is
      valid.

   ``Send by E-Mail`` is disabled if the user has no e-mail address or the mail service is turned off.
   The user's current password keeps working until they use the link.

.. note::

   Links work even when ``Forgot Password?`` is turned off in the login settings
   (``app.login.forgotPassword``). That setting only controls the public form on the login page.

E-Mail Texts
------------

You can choose your own e-mail templates under ``Settings > Mail > Email templates``. If no template
is chosen, CARE uses a built-in English text, which also states how long the link is valid.

- **Link from Share Login**: ``Password setup email`` (``email.template.accountSetup``)
- **Link from Reset Password**: ``Password reset email`` (``email.template.passwordReset``)
- **Initial password**: always the built-in English text, because templates have no placeholder for
  the password

Templates are of type "Email - General" and can use the placeholders ``username``, ``firstName``,
``lastName`` and ``link``. They have no placeholder for the link's validity, so mention it in the
template text if needed. See :doc:`templates` for how to create e-mail templates.

.. warning::

   The Moodle feedback text and the built-in e-mail texts are in English only.
