"use strict";

const assert = require("node:assert/strict");

const render_topic_actions_popover = require("../templates/popovers/left_sidebar/left_sidebar_topic_actions_popover.hbs");
const render_topic_desktop_alerts_popover = require("../templates/popovers/left_sidebar/left_sidebar_topic_desktop_alerts_popover.hbs");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");
const {page_params} = require("./lib/zpage_params.cjs");

const tippy_instances = [];
let active_focus_element = null;
let body_element;

function make_fake_document() {
    body_element = {
        tagName: "BODY",
        matches: () => false,
    };
    active_focus_element = body_element;

    return {
        body: body_element,
        get activeElement() {
            return active_focus_element;
        },
    };
}

const fake_document = make_fake_document();
set_global("document", fake_document);

function create_fake_popper() {
    const handlers = new Map();
    const delegated_handlers = new Map();
    let content_html = "";
    let close_button = null;

    function register_delegated_handler(child_selector, event_type, handler) {
        if (!delegated_handlers.has(child_selector)) {
            delegated_handlers.set(child_selector, new Map());
        }
        delegated_handlers.get(child_selector).set(event_type, handler);
    }

    const popper = {
        _tippy: undefined,
        get html() {
            return content_html;
        },
        set_content(html) {
            content_html = html;
            if (html.includes("topic-desktop-alerts-close")) {
                close_button = {
                    focus() {
                        active_focus_element = close_button;
                    },
                };
            } else {
                close_button = null;
            }
        },
        trigger_delegated(event_type, child_selector, target_element) {
            const handler = delegated_handlers.get(child_selector)?.get(event_type);
            assert.ok(handler, `Expected ${event_type} handler for ${child_selector}`);
            handler.call(target_element ?? popper, {
                preventDefault: noop,
                stopPropagation: noop,
                currentTarget: target_element ?? popper,
            });
        },
        to_$() {
            return {
                length: 1,
                attr: () => "popover-menu",
                on(event_type, ...args) {
                    if (args.length === 1) {
                        handlers.set(event_type, args[0]);
                    } else {
                        const [child_selector, handler] = args;
                        register_delegated_handler(child_selector, event_type, handler);
                    }
                    return this;
                },
                one(event_type, child_selector, handler) {
                    register_delegated_handler(child_selector, event_type, (...cb_args) => {
                        delegated_handlers.get(child_selector).delete(event_type);
                        return handler.apply(this, cb_args);
                    });
                    return this;
                },
                find(selector) {
                    assert.equal(selector, "a, [tabindex='0']");
                    const target_item = close_button ?? {
                        focus_visible: false,
                        matches(sel) {
                            return sel === ":focus-visible" && this.focus_visible;
                        },
                        focus() {
                            active_focus_element = target_item;
                        },
                    };
                    return {
                        length: 1,
                        eq(index) {
                            assert.equal(index, 0);
                            return make_button_jq(target_item);
                        },
                    };
                },
            };
        },
    };
    return popper;
}

function make_button_jq(elem) {
    return {
        length: 1,
        0: elem,
        expectOne() {
            return this;
        },
        trigger(event_name) {
            if (event_name === "focus") {
                elem.focus();
            }
            return this;
        },
    };
}

function tippy_mock(target, props) {
    const popper = create_fake_popper();
    const instance = {
        reference: target,
        popper,
        props,
        state: {
            isVisible: false,
            placement: props.placement ?? "right",
        },
        setContent(html) {
            popper.set_content(html);
        },
        hide() {
            assert.ok(this.state.isVisible);
            this.state.isVisible = false;
            props.onHidden?.(this);
        },
        destroy() {
            // Removing the mounted popover DOM drops focus from inside the
            // popover back to document.body, matching browser behavior.
            if (active_focus_element !== body_element && active_focus_element !== target) {
                active_focus_element = body_element;
            }
            delete target._tippy;
            const idx = tippy_instances.indexOf(this);
            if (idx !== -1) {
                tippy_instances.splice(idx, 1);
            }
        },
    };
    popper._tippy = instance;
    target._tippy = instance;
    tippy_instances.push(instance);

    if (props.showOnCreate) {
        props.onShow?.(instance);
        instance.state.isVisible = true;
        props.onMount?.(instance);
    }
    return instance;
}
tippy_mock.hideAll = () => {
    const instances = [...tippy_instances];
    for (const inst of instances) {
        inst.hide();
    }
};
tippy_mock.setDefaultProps = noop;

mock_esm("tippy.js", {
    default: tippy_mock,
    hideAll: tippy_mock.hideAll,
});

mock_esm("../src/electron_bridge");
mock_esm("../src/tippyjs", {
    get_actual_placement: (instance) => instance.state.placement,
});
mock_esm("../src/ui_util", {
    parse_html: (html) => html,
    show_left_sidebar_menu_icon: noop,
    hide_left_sidebar_menu_icon: noop,
});
mock_esm("../src/message_store", {
    topic_links_from_narrow: () => [],
    topic_links_to_narrow: () => [],
});
mock_esm("../src/starred_messages", {
    get_count_in_topic: () => 0,
});
mock_esm("../src/unread", {
    num_unread_for_topic: () => 0,
});
mock_esm("../src/narrow_state", {
    stream_id: () => undefined,
    topic: () => undefined,
});
let visibility_swap_calls = 0;
mock_esm("../src/recent_view_ui", {
    update_visibility_icon_swap_state() {
        visibility_swap_calls += 1;
    },
});
const marked_read_topics = [];
mock_esm("../src/unread_ops", {
    mark_topic_as_read(stream_id, topic_name) {
        marked_read_topics.push({stream_id, topic_name});
    },
});
mock_esm("../src/settings_data", {
    user_can_summarize_topics: () => false,
    user_has_permission_for_group_setting: () => false,
    user_can_move_messages_between_streams: () => false,
    user_can_move_messages_to_another_topic: () => false,
    user_can_resolve_topic: () => false,
});

const desktop_notifications = zrequire("desktop_notifications");
const people = zrequire("people");
const popover_menus = zrequire("popover_menus");
const popover_menus_data = zrequire("popover_menus_data");
const popovers = zrequire("popovers");
const {set_current_user, set_realm} = zrequire("state_data");
const stream_data = zrequire("stream_data");
const topic_popover = zrequire("topic_popover");
const user_settings = {};
zrequire("user_settings").initialize_user_settings({user_settings});
const user_topics = zrequire("user_topics");

const current_user = {};
set_current_user(current_user);
const realm = make_realm();
set_realm(realm);

// Mock HTMLElement so topic_popover checks pass where needed.
set_global("HTMLElement", Object);

function make_trigger_element({stream_id, topic_name, url, kind = "left_sidebar"}) {
    let trigger_visible = false;
    const recent_view_focusable = {
        length: 1,
        toggleClass(cls, visible) {
            assert.equal(cls, "topic-popover-visible");
            trigger_visible = visible;
        },
        hasClass(cls) {
            return cls === "recent-view-topic-visibility";
        },
    };
    const topic_box = {
        focus() {
            active_focus_element = topic_box;
        },
    };
    const recipient_button = {
        focus_visible: false,
        matches(sel) {
            return sel === ":focus-visible" && this.focus_visible;
        },
        focus() {
            active_focus_element = recipient_button;
        },
    };
    const reference = {
        focus_visible: false,
        classList: {
            contains(cls) {
                if (kind === "left_sidebar") {
                    return cls === "topic-sidebar-menu-icon";
                }
                if (kind === "recipient_bar") {
                    return cls === "recipient-row-topic-menu" || cls === "recipient-bar-control";
                }
                if (kind === "recent_view") {
                    return cls === "visibility-status-icon";
                }
                return cls === "inbox-topic-menu";
            },
        },
        matches(sel) {
            return sel === ":focus-visible" && this.focus_visible;
        },
        focus() {
            active_focus_element = reference;
        },
        to_$() {
            return {
                length: 1,
                expectOne() {
                    return this;
                },
                closest(selector) {
                    if (selector === ".topic-sidebar-menu-icon") {
                        return this;
                    }
                    if (selector === ".narrow-filter") {
                        return {
                            expectOne() {
                                return this;
                            },
                            attr: (name) =>
                                name === "data-stream-id" ? String(stream_id) : undefined,
                        };
                    }
                    if (selector === "li") {
                        return {
                            expectOne() {
                                return this;
                            },
                            attr: (name) => (name === "data-topic-name" ? topic_name : undefined),
                            find: () => ({length: 1, 0: {href: url}}),
                        };
                    }
                    if (selector === ".topic-box, .selectable_sidebar_block") {
                        return kind === "left_sidebar" ? [topic_box] : [];
                    }
                    if (selector === "[tabindex='0']") {
                        return kind === "inbox" ? [reference] : [];
                    }
                    if (selector === ".recent_view_focusable, .inbox-action-button") {
                        return kind === "recent_view" ? recent_view_focusable : {length: 0};
                    }
                    assert.equal(selector, ".message_header");
                    return {
                        expectOne() {
                            return this;
                        },
                        attr(name) {
                            if (name === "data-stream-id") {
                                return String(stream_id);
                            }
                            assert.equal(name, "data-topic-name");
                            return topic_name;
                        },
                    };
                },
                find(selector) {
                    assert.equal(selector, "button, [tabindex='0']");
                    return kind === "recipient_bar" ? [recipient_button] : [];
                },
                attr(name) {
                    if (name === "data-stream-id") {
                        return String(stream_id);
                    }
                    if (name === "data-topic-name") {
                        return topic_name;
                    }
                    assert.equal(name, "data-topic-url");
                    return url;
                },
            };
        },
    };
    return {
        reference,
        topic_box,
        recipient_button,
        is_trigger_visible: () => trigger_visible,
    };
}

run_test("topic_popover_explain_desktop_alerts_cases", ({disallow, disallow_rewire, override}) => {
    tippy_instances.length = 0;
    visibility_swap_calls = 0;
    marked_read_topics.length = 0;
    stream_data.clear_subscriptions();
    user_topics.set_user_topics([]);
    page_params.is_spectator = false;

    const prem = make_user({
        user_id: 99,
        full_name: "Prem",
        email: "prem@example.com",
    });
    people.init();
    people.add_active_user(prem);
    people.initialize_current_user(prem.user_id);
    override(current_user, "user_id", prem.user_id);
    override(current_user, "full_name", prem.full_name);
    override(current_user, "is_admin", false);
    override(realm, "realm_url", "https://zulip.example.com");

    const development = make_stream({
        subscribed: true,
        name: "development",
        stream_id: 10,
        is_muted: false,
        desktop_notifications: false,
    });
    const announcements = make_stream({
        subscribed: true,
        name: "announcements",
        stream_id: 20,
        is_muted: false,
        desktop_notifications: true,
    });
    stream_data.add_sub_for_tests(development);
    stream_data.add_sub_for_tests(announcements);

    user_topics.update_user_topics(
        development.stream_id,
        development.name,
        "GSoC applications",
        user_topics.all_visibility_policies.MUTED,
        1,
    );
    user_topics.update_user_topics(
        development.stream_id,
        development.name,
        "Muted off",
        user_topics.all_visibility_policies.MUTED,
        1,
    );
    user_topics.update_user_topics(
        development.stream_id,
        development.name,
        "Mentors",
        user_topics.all_visibility_policies.FOLLOWED,
        1,
    );

    override(user_settings, "enable_stream_desktop_notifications", false);
    override(user_settings, "enable_followed_topic_desktop_notifications", false);
    override(user_settings, "enable_desktop_notifications", true);
    override(user_settings, "hide_ai_features", true);

    class TrackingNotification {
        static permission = "granted";

        /* istanbul ignore next */
        constructor() {
            throw new Error("unexpected Notification construction");
        }
    }
    disallow(TrackingNotification, "requestPermission");
    desktop_notifications.set_notification_api(TrackingNotification);

    disallow_rewire(user_topics, "set_user_topic_visibility_policy");

    topic_popover.initialize();

    const sidebar_keydown = $("body").get_on_handler(
        "keydown",
        "#stream_filters .topic-sidebar-menu-icon",
    );
    const inbox_keydown = $("body").get_on_handler("keydown", ".inbox-row .inbox-topic-menu");
    const recipient_click = $("body").get_on_handler(
        "click",
        ".recipient-row-topic-menu, .recent_view_focusable .visibility-status-icon",
    );

    // Case 1: Open topic menu and "Explain desktop alerts" by keyboard, then press Escape.
    const gsoc_trigger = make_trigger_element({
        stream_id: development.stream_id,
        topic_name: "GSoC applications",
        url: "https://zulip.example.com/#narrow/channel/10-development/topic/GSoC.20applications",
        kind: "left_sidebar",
    });
    gsoc_trigger.reference.focus_visible = true;
    active_focus_element = gsoc_trigger.reference;

    sidebar_keydown.call(gsoc_trigger.reference, {
        key: "Enter",
        preventDefault: noop,
        stopPropagation: noop,
    });

    const topics_menu_instance = popover_menus.popover_instances.topics_menu;
    assert.ok(topics_menu_instance !== null);
    assert.ok(topics_menu_instance.popper.html.includes("sidebar-popover-explain-desktop-alerts"));
    assert.ok(topics_menu_instance.popper.html.includes("Explain desktop alerts"));

    // Activate the menu item via keyboard (Enter while focused item has :focus-visible).
    active_focus_element = {
        matches: (sel) => sel === ":focus-visible",
    };
    topics_menu_instance.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );

    assert.equal(popover_menus.popover_instances.topics_menu, null);
    const alerts_instance = popover_menus.popover_instances.topic_desktop_alerts;
    assert.ok(alerts_instance !== null);
    assert.ok(alerts_instance.state.isVisible);
    assert.ok(alerts_instance.popper.html.includes("Personal @mention"));
    assert.ok(alerts_instance.popper.html.includes("GSoC applications"));
    assert.ok(alerts_instance.popper.html.includes("Example from mentor"));
    assert.ok(alerts_instance.popper.html.includes("@Prem"));
    assert.ok(alerts_instance.popper.html.includes("please check your application."));
    assert.ok(alerts_instance.popper.html.includes("On in Zulip"));
    assert.ok(
        alerts_instance.popper.html.includes(
            "This topic is muted, but personal mentions can still alert you. You have desktop alerts enabled for mentions.",
        ),
    );

    // Pressing Escape calls popovers.hide_all() (which runs tippy.hideAll).
    popovers.hide_all();
    assert.equal(popover_menus.popover_instances.topic_desktop_alerts, null);
    assert.equal(active_focus_element, gsoc_trigger.topic_box);

    // Opening the menu by keyboard remembers keyboard mode even if the clicked
    // menu item lacks :focus-visible when opening the explanation popover.
    active_focus_element = gsoc_trigger.reference;
    sidebar_keydown.call(gsoc_trigger.reference, {
        key: "Enter",
        preventDefault: noop,
        stopPropagation: noop,
    });
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    popovers.hide_all();
    assert.equal(active_focus_element, gsoc_trigger.topic_box);

    // Also test keyboard open -> Escape focus return from Inbox trigger (.inbox-topic-menu).
    const inbox_trigger = make_trigger_element({
        stream_id: development.stream_id,
        topic_name: "GSoC applications",
        url: "https://zulip.example.com/#narrow/channel/10-development/topic/GSoC.20applications",
        kind: "inbox",
    });
    inbox_trigger.reference.focus_visible = true;
    active_focus_element = inbox_trigger.reference;
    inbox_keydown.call(inbox_trigger.reference, {
        key: "Enter",
        preventDefault: noop,
        stopPropagation: noop,
    });
    active_focus_element = {matches: (sel) => sel === ":focus-visible"};
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    popovers.hide_all();
    assert.equal(active_focus_element, inbox_trigger.reference);

    // Case 5: Browser permission denied shows On in Zulip plus device warning, zero constructors.
    TrackingNotification.permission = "denied";
    active_focus_element = body_element;
    const sidebar_click = $("body").get_on_handler(
        "click",
        "#stream_filters .topic-sidebar-menu-icon",
    );
    sidebar_click.call(gsoc_trigger.reference, {
        preventDefault: noop,
        stopPropagation: noop,
    });
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    const denied_html = popover_menus.popover_instances.topic_desktop_alerts.popper.html;
    assert.ok(denied_html.includes("On in Zulip"));
    assert.ok(denied_html.includes("Your browser is blocking desktop notifications."));

    // Close via the panel's Close button. Mouse-opened popovers leave focus on body.
    popover_menus.popover_instances.topic_desktop_alerts.popper.trigger_delegated(
        "click",
        ".topic-desktop-alerts-close",
    );
    assert.equal(popover_menus.popover_instances.topic_desktop_alerts, null);
    assert.equal(active_focus_element, body_element);

    // Default (unprompted) browser permission shows the non-blocking prompt warning
    // without calling Notification.requestPermission.
    TrackingNotification.permission = "default";
    sidebar_click.call(gsoc_trigger.reference, {
        preventDefault: noop,
        stopPropagation: noop,
    });
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    const default_perm_html = popover_menus.popover_instances.topic_desktop_alerts.popper.html;
    assert.ok(
        default_perm_html.includes(
            "Your browser has not granted permission for desktop notifications.",
        ),
    );
    popovers.hide_all();
    TrackingNotification.permission = "granted";

    // Case 9: Switch topics with different effective settings in succession.
    override(user_settings, "enable_desktop_notifications", false);
    const release_trigger = make_trigger_element({
        stream_id: announcements.stream_id,
        topic_name: "Release",
        url: "https://zulip.example.com/#narrow/channel/20-announcements/topic/Release",
        kind: "recipient_bar",
    });
    recipient_click.call(release_trigger.reference, {
        preventDefault: noop,
        stopPropagation: noop,
    });
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    const release_html = popover_menus.popover_instances.topic_desktop_alerts.popper.html;
    assert.ok(release_html.includes("Release"));
    assert.ok(release_html.includes("#announcements"));
    assert.ok(release_html.includes("On in Zulip"));
    assert.ok(
        release_html.includes(
            "Desktop alerts for mentions are off, but you have desktop alerts enabled for all messages in this channel.",
        ),
    );
    popovers.hide_all();

    const muted_off_trigger = make_trigger_element({
        stream_id: development.stream_id,
        topic_name: "Muted off",
        url: "https://zulip.example.com/#narrow/channel/10-development/topic/Muted.20off",
        kind: "left_sidebar",
    });
    sidebar_click.call(muted_off_trigger.reference, {
        preventDefault: noop,
        stopPropagation: noop,
    });
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    const muted_off_html = popover_menus.popover_instances.topic_desktop_alerts.popper.html;
    assert.ok(muted_off_html.includes("Muted off"));
    assert.ok(muted_off_html.includes("#development"));
    assert.ok(muted_off_html.includes("Off"));
    assert.ok(
        muted_off_html.includes(
            "This topic is muted, and desktop alerts for mentions and for this channel are off.",
        ),
    );
    popovers.hide_all();

    // Followed-topic trigger with mentions off.
    override(user_settings, "enable_followed_topic_desktop_notifications", true);
    const mentors_trigger = make_trigger_element({
        stream_id: development.stream_id,
        topic_name: "Mentors",
        url: "https://zulip.example.com/#narrow/channel/10-development/topic/Mentors",
        kind: "left_sidebar",
    });
    sidebar_click.call(mentors_trigger.reference, {
        preventDefault: noop,
        stopPropagation: noop,
    });
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    const mentors_html = popover_menus.popover_instances.topic_desktop_alerts.popper.html;
    assert.ok(mentors_html.includes("Mentors"));
    assert.ok(mentors_html.includes("On in Zulip"));
    assert.ok(
        mentors_html.includes(
            "You follow this topic. Desktop alerts for mentions are off, but you have desktop alerts enabled for followed topics.",
        ),
    );
    popovers.hide_all();

    // Verify rendered topic actions menu omits Explain desktop alerts for spectators,
    // and desktop alert panel escapes HTML in user display names cleanly.
    const topic_url =
        "https://zulip.example.com/#narrow/channel/10-development/topic/GSoC.20applications";
    override(page_params, "is_spectator", true);
    const spectator_menu_html = render_topic_actions_popover(
        popover_menus_data.get_topic_popover_content_context({
            stream_id: development.stream_id,
            topic_name: "GSoC applications",
            url: topic_url,
        }),
    );
    assert.ok(!spectator_menu_html.includes("sidebar-popover-explain-desktop-alerts"));

    override(page_params, "is_spectator", false);
    const non_spectator_menu_html = render_topic_actions_popover(
        popover_menus_data.get_topic_popover_content_context({
            stream_id: development.stream_id,
            topic_name: "GSoC applications",
            url: topic_url,
        }),
    );
    assert.ok(non_spectator_menu_html.includes("sidebar-popover-explain-desktop-alerts"));

    // Verify recipient-bar keyboard open -> Escape restores focus to its button.
    const recipient_kbd_trigger = make_trigger_element({
        stream_id: announcements.stream_id,
        topic_name: "Release",
        url: "https://zulip.example.com/#narrow/channel/20-announcements/topic/Release",
        kind: "recipient_bar",
    });
    const recipient_keydown = $("body").get_on_handler(
        "keydown",
        ".recipient-row-topic-menu, .recent_view_focusable .visibility-status-icon",
    );
    recipient_kbd_trigger.recipient_button.focus_visible = true;
    active_focus_element = recipient_kbd_trigger.recipient_button;
    recipient_keydown.call(recipient_kbd_trigger.reference, {
        key: "Enter",
        preventDefault: noop,
        stopPropagation: noop,
    });
    active_focus_element = {matches: (sel) => sel === ":focus-visible"};
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    popovers.hide_all();
    assert.equal(active_focus_element, recipient_kbd_trigger.recipient_button);

    const escaped_html = render_topic_desktop_alerts_popover({
        stream_name: "development",
        topic_display_name: "GSoC applications",
        is_empty_string_topic: false,
        user_full_name: "<Prem & Co>",
        allowed_in_zulip: true,
        status_text: "On in Zulip",
        reason_text: "Reason",
        browser_warning_text: undefined,
    });
    assert.ok(escaped_html.includes("@&lt;Prem &amp; Co&gt;"));

    // Recent view triggers keep visibility state synced across menu -> explanation
    // and fall back to focusing the reference itself on Escape.
    const recent_view_trigger = make_trigger_element({
        stream_id: development.stream_id,
        topic_name: "GSoC applications",
        url: topic_url,
        kind: "recent_view",
    });
    recent_view_trigger.reference.focus_visible = true;
    active_focus_element = recent_view_trigger.reference;
    recipient_keydown.call(recent_view_trigger.reference, {
        key: "Enter",
        preventDefault: noop,
        stopPropagation: noop,
    });
    assert.equal(recent_view_trigger.is_trigger_visible(), true);
    assert.equal(visibility_swap_calls, 1);

    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-explain-desktop-alerts",
    );
    assert.equal(recent_view_trigger.is_trigger_visible(), true);
    assert.equal(visibility_swap_calls, 3);
    popovers.hide_all();
    assert.equal(recent_view_trigger.is_trigger_visible(), false);
    assert.equal(visibility_swap_calls, 4);
    assert.equal(active_focus_element, recent_view_trigger.reference);

    // Direct open/toggle on the explanation popover and one-shot menu item clicks.
    topic_popover.open_desktop_alerts_explanation(
        development.stream_id,
        "GSoC applications",
        "right",
        gsoc_trigger.reference,
    );
    assert.ok(popover_menus.popover_instances.topic_desktop_alerts !== null);
    topic_popover.open_desktop_alerts_explanation(
        development.stream_id,
        "GSoC applications",
        "right",
        gsoc_trigger.reference,
    );
    assert.equal(popover_menus.popover_instances.topic_desktop_alerts, null);

    sidebar_click.call(gsoc_trigger.reference, {
        preventDefault: noop,
        stopPropagation: noop,
    });
    popover_menus.popover_instances.topics_menu.popper.trigger_delegated(
        "click",
        ".sidebar-popover-mark-topic-read",
    );
    assert.deepEqual(marked_read_topics, [
        {stream_id: development.stream_id, topic_name: "GSoC applications"},
    ]);
    assert.equal(popover_menus.popover_instances.topics_menu, null);

    desktop_notifications.set_notification_api(undefined);
});
