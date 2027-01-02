import assert from "minimalistic-assert";
import * as z from "zod/mini";

export type PollDataConfig = {
    message_sender_id: number;
    current_user_id: number;
    is_my_poll: boolean;
    question: string;
    options: string[];
    rendered_question_html?: string | undefined;
    rendered_options_html?: string[] | undefined;
    comma_separated_names: (user_ids: number[]) => string;
    report_error_function: (msg: string, more_info?: Record<string, unknown>) => void;
};

export type PollOptionData = {
    option: string;
    rendered_option_html: string;
    names: string;
    count: number;
    key: string;
    current_user_vote: boolean;
};

type PollOption = {
    option: string;
    rendered_option_html: string;
    user_id: number | string;
    votes: Map<number, number>;
};

export type WidgetData = {
    options: PollOptionData[];
    question: string;
    rendered_question_html: string;
};

/*
    EVENT TYPES FOLLOW.

    The inbound types have exactly the same shape as the
    outbound types. It's a peer-to-peer protocol.

    Alice send the NewOption message (outbound).
    Bob receives the NewOption message (inbound).

    It's actually that simple.
*/

export const new_option_schema = z.object({
    type: z.literal("new_option"),
    idx: z.number(),
    option: z.string(),
    rendered_option_html: z.optional(z.string()),
});
type NewOption = {
    type: string;
    idx: number;
    option: string;
    rendered_option_html?: string | undefined;
};

export const question_schema = z.object({
    type: z.literal("question"),
    question: z.string(),
    rendered_question_html: z.optional(z.string()),
});
type Question = {type: string; question: string; rendered_question_html?: string | undefined};

export const vote_schema = z.object({
    type: z.literal("vote"),
    key: z.string(),
    vote: z.number(),
});
type Vote = {type: string; key: string; vote: number};

/* ---------------------- */

export const poll_widget_extra_data_schema = z.object({
    question: z.optional(z.string()),
    options: z.optional(z.array(z.string())),
    rendered_question_html: z.optional(z.string()),
    rendered_options_html: z.optional(z.array(z.string())),
});

export type PollWidgetExtraData = z.infer<typeof poll_widget_extra_data_schema>;

export type PollWidgetOutboundData = NewOption | Question | Vote;

// Any single user should send add a finite number of options
// to a poll. We arbitrarily pick this value.
const MAX_IDX = 1000;

export class PollData {
    // This object just holds data for a poll, although it
    // works closely with the widget's concept of how data
    // should be represented for rendering, plus how the
    // server sends us data.

    key_to_option = new Map<string, PollOption>();
    my_idx = 1;
    message_sender_id: number;
    me: number;
    is_my_poll: boolean;
    poll_question: string;
    rendered_poll_question: string;
    input_mode: boolean;
    comma_separated_names: (user_ids: number[]) => string;
    report_error_function: (error_message: string) => void;

    constructor({
        message_sender_id,
        current_user_id,
        is_my_poll,
        question,
        options,
        rendered_question_html,
        rendered_options_html,
        comma_separated_names,
        report_error_function,
    }: PollDataConfig) {
        this.message_sender_id = message_sender_id;
        this.me = current_user_id;
        this.is_my_poll = is_my_poll;
        this.poll_question = question;
        this.rendered_poll_question = rendered_question_html ?? "";
        this.input_mode = is_my_poll; // for now
        this.comma_separated_names = comma_separated_names;
        this.report_error_function = report_error_function;

        if (question) {
            this.set_question(question, rendered_question_html);
        }

        for (const [i, option] of options.entries()) {
            this.handle_new_option_event("canned", {
                idx: i,
                option,
                rendered_option_html: rendered_options_html?.[i],
                type: "new_option",
            });
        }
    }

    new_option_event(option: string): NewOption {
        const event = {
            type: "new_option",
            idx: this.my_idx,
            option,
        };

        this.my_idx += 1;

        return event;
    }

    handle_new_option_event(sender_id: string | number, data: NewOption): void {
        // All message readers may add a new option to the poll.
        const {idx, option, rendered_option_html} = data;
        const options = this.get_widget_data().options;

        // While the UI doesn't allow adding duplicate options
        // to an existing poll, the /poll command syntax to create
        // them does not prevent duplicates, so we suppress them here.
        if (this.is_option_present(options, option)) {
            return;
        }

        if (idx < 0 || idx > MAX_IDX) {
            this.report_error_function("poll widget: idx out of bound");
            return;
        }

        const key = `${sender_id},${idx}`;
        const votes = new Map<number, number>();

        this.key_to_option.set(key, {
            option,
            rendered_option_html: rendered_option_html ?? "",
            user_id: sender_id,
            votes,
        });

        // I may have added a poll option from another device.
        if (sender_id === this.me && this.my_idx <= idx) {
            this.my_idx = idx + 1;
        }
    }

    question_event(question: string): Question | undefined {
        const event = {
            type: "question",
            question,
        };
        if (this.is_my_poll) {
            return event;
        }
        return undefined;
    }

    handle_question_event(sender_id: number, data: Question): void {
        // Only the message author can edit questions.
        if (sender_id !== this.message_sender_id) {
            this.report_error_function(`user ${sender_id} is not allowed to edit the question`);
            return;
        }

        this.set_question(data.question, data.rendered_question_html);
    }

    vote_event(key: string): Vote {
        let vote = 1;

        // toggle
        assert(this.key_to_option.has(key), `option key not found: ${key}`);
        if (this.key_to_option.get(key)!.votes.get(this.me)) {
            vote = -1;
        }

        const event = {
            type: "vote",
            key,
            vote,
        };

        return event;
    }

    handle_vote_event(sender_id: number, data: Vote): void {
        const {key, vote} = data;

        // All message readers may vote on poll options.
        if (!(vote === 1 || vote === -1)) {
            this.report_error_function("poll widget: bad value for inbound vote count");
            return;
        }

        const option = this.key_to_option.get(key);

        if (option === undefined) {
            this.report_error_function("unknown key for poll: " + key);
            return;
        }

        const votes = option.votes;

        if (vote === 1) {
            votes.set(sender_id, 1);
        } else {
            votes.delete(sender_id);
        }
    }

    set_question(new_question: string, rendered_question_html?: string): void {
        this.input_mode = false;
        this.poll_question = new_question;
        this.rendered_poll_question = rendered_question_html ?? "";
    }

    get_question(): string {
        return this.poll_question;
    }

    set_input_mode(): void {
        this.input_mode = true;
    }

    clear_input_mode(): void {
        this.input_mode = false;
    }

    get_input_mode(): boolean {
        return this.input_mode;
    }

    has_voter_in(user_ids: Set<number>): boolean {
        return this.key_to_option
            .values()
            .some((option) => option.votes.keys().some((user_id) => user_ids.has(user_id)));
    }

    get_widget_data(): WidgetData {
        const options: PollOptionData[] = [];

        for (const [key, obj] of this.key_to_option) {
            const voters = obj.votes.keys().toArray();
            const current_user_vote = obj.votes.has(this.me);

            options.push({
                option: obj.option,
                rendered_option_html: obj.rendered_option_html,
                names: this.comma_separated_names(voters),
                count: voters.length,
                key,
                current_user_vote,
            });
        }

        const widget_data = {
            options,
            question: this.poll_question,
            rendered_question_html: this.rendered_poll_question,
        };

        return widget_data;
    }

    // function to check whether option already exists
    is_option_present(data: PollOptionData[], latest_option: string): boolean {
        return data.some((el) => el.option === latest_option);
    }
}
