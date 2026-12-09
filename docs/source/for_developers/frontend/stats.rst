User Statistics
===============

If users agree to the collection of their behavior traces during registration, the CARE frontend collects and stores
the user face interaction traces in the database. This data can be used to analyze the importance of different features,
compare different implementations and simply generate statistics on users.

If you add new features or components, it makes sense to extend the user statistics logging. Below we outline the stats
logging interface and how to log new interactions.

User Statistics Logging
------------------------

To log statistics you need to provide an action type (i.e. the type of interaction you are logging) and an arbitrary
data object that specifies the parameters of the interaction (e.g. the page number that is moved into the viewport).
Send these information over the websocket on the ``stats`` message type, to log them in the database.

.. code-block:: javascript

    if (this.acceptStats) {
        this.$socket.emit("stats", {
          action: "<action type>",
          data: {}                      //add any data information into the object
        })
    }

Each logged user interaction is assigned a timestamp (according to the time of storing in the backend) and the user id allowing to
generate trace data from all logged interactions.

.. note::

    Statistics are only logged if the user has agreed to the data collection during registration!
    If the user has not agreed, we do not log any statistics. This is ensured by the backend!
    Admins can configure consent defaults in :doc:`../examples/settings`.
    But we also want to reduce the network traffic and the load on the backend, so make sure you check the `acceptStats` flag!

You can inject the `acceptStats` variable into any component by using:

.. code-block:: javascript

    inject: {
        acceptStats: {
            default: () => false
        }
    }


Study Context
-------------
Events logged inside a study should carry the study IDs, so that they can be filtered by study session and step.
There are two step IDs with different meanings:

- ``studyStepId``: the step the logging component belongs to (provided by ``Annotator.vue`` and ``Editor.vue``).
- ``currentStudyStepId``: the step the study session is on (``currentStudyStep``, provided by ``Study.vue``).

Usually both are the same. They differ when an earlier step is shown while the session is on a later one.

In a component, inject the IDs and add the available ones to ``data``:

.. code-block:: javascript

    inject: {
        studySessionId: {default: () => null},
        studyStepId: {default: () => null},
        currentStudyStep: {default: () => null},
    }

The ``BehaviorLogger`` (see below) is not a component and cannot inject. Instead, ``Study.vue`` sets
``studySessionId`` and ``currentStudyStepId`` through ``setStatsContext``, which ``App.vue`` provides, and clears them
when the study is left. The logger adds them to every event it sends and leaves out keys without a value.

Logging a New Interaction
--------------------------
Let's assume we want to log a new interaction ``specialButtonClick`` upon click on a button. Please always use
camelcasing for the action types and make them uniquely identifiable for a specific component in the frontend. This
helps to keep track of the different interaction types and process them in the database.

.. note::

    While more fine-grained behavior logging implies more information, be aware that each logged interaction causes
    network traffic and requires database storage. Please have this in mind and check if you want to track very
    frequent interactions (e.g. mouse movements) or when you log large accompanying statistics data (e.g. whole
    paragraph texts).

To log the button click, we can simply execute the statistics logging snippet defined above on click of the button.
Likewise, you can listen to component events (using a ``watch``) or child component messages (using ``@`` on child
messages).

For our simple example, the code would look like this:

.. code-block:: html

    <template>
     <button id="specialButton" @click="log">Hello!</button>
    </template>

.. code-block:: javascript

    methods: {
        log(){
            if (this.acceptStats) {
                this.$socket.emit("stats", {
                  action: "specialButtonClick",
                  data: {id: Math.random()}
                })
            }
        }
    }

Advanced Logging Class
------------------------
The ``BehaviorLogger`` class is a dedicated logging class that unifies several high-level logging functions in one file.
It is designed to serve as a centralized baseclass for the existing logging functionalities, minimizing the effort of
adding new logging functionalities and to keep the logging logic in one place, without cluttering the project's
components.

The class is implemented in the file frontend/src/assets/behaviorLogger.js.

Currently, the class logs the following interactions:

- Device & Browser Information (``deviceInfo``, see `Device Hardware and Performance`_)
- Device performance (``devicePerformance``, see `Device Hardware and Performance`_)
- Route Changes
- Tab visibility changes
- Mouse move events
- Click events
- Specific key down events (currently only cmd/ctrl + f to detect search start)
- Window focus and blur events (logged as ``windowFocusChange`` with ``focused`` and the ``duration`` away in ms; also used to detect search end)

Device Hardware and Performance
^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^^

To learn which computers users work on and how fast they are (and so which performance tier of
``frontend/src/assets/performanceMonitor.js`` they end up in), two events are logged for consenting users:

``deviceInfo`` (once per page load, when the page is idle)
    ``screenSize``, ``deviceType``, ``browserInfo`` (user agent) and ``hardware``:
    ``cpuCores`` (logical threads), ``memoryGb`` (rounded by the browser, Chromium only), ``gpu``
    (``vendor`` / ``renderer`` as reported by WebGL), ``devicePixelRatio`` (physical pixels per CSS
    pixel: with ``screenSize`` it gives the real resolution), ``viewport``, ``touchPoints`` and
    ``connection`` (``effectiveType``,
    ``downlinkMbps``, ``rttMs``, ``saveData``). Values a browser does not expose are ``null``.

``devicePerformance``
    The measurements of the performance monitor: ``benchmarkMs`` (run time of a fixed JavaScript
    workload, lower is faster, about 1 ms on a current desktop), ``longTaskRatio`` (share of time the
    page was blocked by tasks over 50 ms, Chromium only), ``tier`` (``high`` / ``medium`` / ``low``),
    ``hintTier`` (tier from the hardware hints alone) and ``mode`` (``auto`` or a forced tier).
    ``reason`` says why it was sent:

    - ``initial``: first measurement of the page load
    - ``tierChange``: the tier changed
    - ``summary``: every 10 probes (about 5 minutes of visible use) or when the tab is hidden, with
      ``probes``, ``benchmarkMedianMs``, ``benchmarkMinMs``, ``benchmarkMaxMs`` and ``longTaskRatioAvg``

    Like the other BehaviorLogger events, both carry the study context, so the speed can be related to
    a study session. Note that DevTools CPU throttling also shows in ``benchmarkMs``.

Extending the Logging Class
^^^^^^^^^^^^^^^^^^^^^^^^^^^^

To log a new interaction, you can extend an existing logging function or create a new one. For example, we could extend
the key down logging function to log a new interaction when the user presses a specific key or key combination:

.. code-block:: javascript

        handleKeyDown(event) {
            // Previous code ...
            if ((event.metaKey || event.ctrlKey) && event.key === 'f') {
                // Search started
                this.startSearch();
            }
            // New code ...
            if (event.key === 's') {
                this.handleNewInteraction();
            }
        }

The ``handleNewInteraction`` function would then dictate the logic on how to interpret the event and send the log to
the statistics table.

.. code-block:: javascript

        handleNewInteraction() {
            this.emit("newInteraction", {id: Math.random()})
        }

.. important::
    When extending the BehaviorLogger class, make sure to follow these general guidelines:

    1. Bind new logging functions in the constructor to maintain the correct context.
    2. Add new event listeners to both ``init()`` and ``destroy()`` methods.
    3. Send events with ``this.emit(action, data)``, not ``this.socket.emit``, so that the study context is added.
    4. Consider performance optimizations (like debouncing) for frequent events.
    5. If an action can be sent several times per second, add it to ``BUFFERED_ACTIONS`` in
       ``backend/webserver/sockets/statistic.js``. All other actions are written to the database right away.

Usage in CARE
^^^^^^^^^^^^^^^^^^^^^^^^^^^^

The ``BehaviorLogger`` class is instantiated in the main App component (`App.vue`).
It is initialized after the application settings are loaded, as it requires access to certain configuration values
(like the mouse debounce time).

This initialization ensures that user behavior logging begins as soon as the application is ready,
providing comprehensive tracking of user interactions from the start of the user session.