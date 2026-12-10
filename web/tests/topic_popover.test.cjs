"use strict";

const assert = require("node:assert/strict");

const {make_realm} = require("./lib/example_realm.cjs");
const {make_stream} = require("./lib/example_stream.cjs");
const {make_user} = require("./lib/example_user.cjs");
const {mock_esm, set_global, zrequire} = require("./lib/namespace.cjs");
const {run_test, noop} = require("./lib/test.cjs");
const {$} = require("./lib/zjquery.cjs");
const {page_params} = require("./lib/zpage_params.cjs");

const render_topic_actions_popover = require("../templates/popovers/left_sidebar/left_sidebar_topic_actions_popover.hbs");
const render_topic_desktop_alerts_popover = require("../templates/popovers/left_sidebar/left_sidebar_topic_desktop_alerts_popover.hbs");

const tippy_instances = [];
let active_focus_element = null;
let body_element;

function make_fake_document() {
    body_element = {
        tagName: "BODY",
        matches: () => false,
        focus() {
            active_focus_element = body_element;
        },
    };
    active_focus_element = body_element;

    return {
        body: body_element,
        get activeElement() {
            return active_focus_element;
        },
        createElement(tag) {
            if (tag === "template") {
                return {
                    innerHTML: "",
                    get content() {
                        return this.innerHTML;
                    },
                };
            }
            return {
                tagName: tag.toUpperCase(),
                innerHTML: "",
            };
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

    const popper = {
        _tippy: undefined,
        get html() {
            return content_html;
        },
        set_content(html) {
            content_html = html;
            if (html.includes("topic-desktop-alerts-close")) {
                close_button = {
                    focus_visible: false,
                    matches(sel) {
                        return sel === ":focus-visible" && this.focus_visible;
                    },
                    focus() {
                        active_focus_element = close_button;
                    },
                    getClientRects() {
                        return [{}];
                    },
                    to_$() {
                        return make_button_jq(close_button);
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
                        if (!delegated_handlers.has(child_selector)) {
                            delegated_handlers.set(child_selector, new Map());
                        }
                        delegated_handlers.get(child_selector).set(event_type, handler);
                    }
                    return this;
                },
                one(event_type, ...args) {
                    if (args.length === 1) {
                        handlers.set(event_type, args[0]);
                    } else {
                        const [child_selector, handler] = args;
                        if (!delegated_handlers.has(child_selector)) {
                            delegated_handlers.set(child_selector, new Map());
                        }
                        delegated_handlers.get(child_selector).set(event_type, (...cb_args) => {
                            delegated_handlers.get(child_selector).delete(event_type);
                            return handler.apply(this, cb_args);
                        });
                    }
                    return this;
                },
                find(selector) {
                    if (selector === "a, [tabindex='0']") {
                        if (close_button !== null) {
                            return {
                                length: 1,
                                eq(index) {
                                    assert.equal(index, 0);
                                    return make_button_jq(close_button);
                                },
                            };
                        }
                        const first_item = {
                            focus_visible: false,
                            matches(sel) {
                                return sel === ":focus-visible" && this.focus_visible;
                            },
                            focus() {
                                active_focus_element = first_item;
                            },
                            to_$() {
                                return make_button_jq(first_item);
                            },
                        };
                        return {
                            length: 1,
                            eq() {
                                return make_button_jq(first_item);
                            },
                        };
                    }
                    if (selector === ".tippy-box") {
                        return {
                            attr: () => undefined,
                            hasClass: () => false,
                            addClass: noop,
                        };
                    }
                    return {length: 0};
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
            if (!this.state.isVisible) {
                return;
            }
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
    for (const inst of [...tippy_instances]) {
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
mock_esm("../src/settings_data", {
    user_can_summarize_topics: () => false,
    user_has_permission_for_group_setting: () => false,
    user_can_move_messages_between_streams: () => false,
    user_can_move_messages_to_another_topic: () => false,
    user_can_resolve_topic: () => false,
});

const channel = zrequire("channel");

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

function make_trigger_element({
    stream_id,
    topic_name,
    url,
    kind = "left_sidebar",
}) {
    let focused_return_target = null;
    const topic_box = {
        focus_visible: false,
        matches(sel) {
            return sel === ":focus-visible" && this.focus_visible;
        },
        focus() {
            focused_return_target = topic_box;
            active_focus_element = topic_box;
        },
    };
    const recipient_button = {
        focus_visible: false,
        matches(sel) {
            return sel === ":focus-visible" && this.focus_visible;
        },
        focus() {
            focused_return_target = recipient_button;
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
                return cls === "inbox-topic-menu";
            },
        },
        matches(sel) {
            return sel === ":focus-visible" && this.focus_visible;
        },
        focus() {
            focused_return_target = reference;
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
                        return {length: 0};
                    }
                    if (selector === ".message_header") {
                        return {
                            expectOne() {
                                return this;
                            },
                            attr(name) {
                                if (name === "data-stream-id") {
                                    return String(stream_id);
                                }
                                if (name === "data-topic-name") {
                                    return topic_name;
                                }
                                return undefined;
                            },
                        };
                    }
                    return {length: 0};
                },
                find(selector) {
                    if (selector === "button, [tabindex='0']") {
                        return kind === "recipient_bar" ? [recipient_button] : [];
                    }
                    return [];
                },
                attr(name) {
                    if (name === "data-stream-id") {
                        return String(stream_id);
                    }
                    if (name === "data-topic-name") {
                        return topic_name;
                    }
                    if (name === "data-topic-url") {
                        return url;
                    }
                    return undefined;
                },
            };
        },
    };
    return {
        reference,
        topic_box,
        recipient_button,
        get_focused_return_target: () => focused_return_target,
    };
}

run_test("topic_popover_explain_desktop_alerts_cases", ({override, override_rewire}) => {
    tippy_instances.length = 0;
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

    let constructor_calls = 0;
    let permission_requests = 0;
    class TrackingNotification {
        static permission = "granted";

        static requestPermission() {
            permission_requests += 1;
            return Promise.resolve(this.permission);
        }

        constructor() {
            constructor_calls += 1;
        }
    }
    desktop_notifications.set_notification_api(TrackingNotification);

    let preference_write_calls = 0;
    override_rewire(
        user_topics,
        "set_user_topic_visibility_policy",
        () => {
            preference_write_calls += 1;
        },
        {unused: false},
    );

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
    topics_menu_instance.popper.trigger_delegated("click", ".sidebar-popover-explain-desktop-alerts");

    assert.equal(popover_menus.popover_instances.topics_menu, null);
    const alerts_instance = popover_menus.popover_instances.topic_desktop_alerts;
    assert.ok(alerts_instance !== null);
    assert.ok(alerts_instance.state.isVisible);
    assert.ok(alerts_instance.popper.html.includes("Personal @mention"));
    assert.ok(alerts_instance.popper.html.includes("GSoC applications"));
    assert.ok(alerts_instance.popper.html.includes("@Prem"));
    assert.ok(alerts_instance.popper.html.includes("please check your application."));
    assert.ok(alerts_instance.popper.html.includes("On in Zulip"));
    assert.ok(
        alerts_instance.popper.html.includes(
            "This topic is muted, but personal mentions can still alert you. You have desktop alerts enabled for mentions.",
        ),
    );
    assert.equal(preference_write_calls, 0);
    assert.equal(constructor_calls, 0);
    assert.equal(permission_requests, 0);

    // Pressing Escape calls popovers.hide_all() (which runs tippy.hideAll).
    popovers.hide_all();
    assert.equal(popover_menus.popover_instances.topic_desktop_alerts, null);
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
    assert.equal(constructor_calls, 0);
    assert.equal(permission_requests, 0);

    // Close via the panel's Close button.
    popover_menus.popover_instances.topic_desktop_alerts.popper.trigger_delegated(
        "click",
        ".topic-desktop-alerts-close",
    );
    assert.equal(popover_menus.popover_instances.topic_desktop_alerts, null);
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
});
