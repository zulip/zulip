import {useEffect, useState} from "react";

import type {Board, Person, Task} from "./api";
import {ApiError, get_my_tasks} from "./api";
import type {DueBucket} from "./format";
import {DUE_BUCKET_LABELS, due_bucket} from "./format";
import type {Route} from "./route";
import {EMPTY_FILTERS} from "./route";
import {DoneMark, DueLabel, PriorityBadge} from "./ui";

type Props = {
    boards: Board[];
    people: Map<number, Person>;
    navigate: (route: Route) => void;
};

const BUCKETS: DueBucket[] = ["overdue", "today", "this_week", "later", "none"];

/**
 * Every active task assigned to me, as "việc của tôi" lists them in chat
 * (E2-T10), then the ones I finished lately, so that completing a task
 * does not make it disappear.
 */
export function MyTasks({boards, navigate}: Props) {
    const [tasks, set_tasks] = useState<Task[] | null>(null);
    const [done_tasks, set_done_tasks] = useState<Task[]>([]);
    const [error, set_error] = useState("");
    const board_names = new Map(boards.map((board) => [board.id, board.name]));

    useEffect(() => {
        get_my_tasks("done").then(set_done_tasks, () => {
            // The active tasks matter most; their error is shown.
        });
        get_my_tasks().then(set_tasks, (error: unknown) => {
            set_error(
                error instanceof ApiError
                    ? error.msg_vi()
                    : "Không tải được việc.",
            );
        });
    }, []);

    if (error) return <p className="page-error">{error}</p>;
    if (tasks === null) return <p className="loading">Đang tải…</p>;

    const now = new Date();
    function task_item(task: Task) {
        return (
            <li key={task.id}>
                <a
                    className="my-task"
                    href={`#/board/${task.board_id}?task=${task.id}`}
                    onClick={(event) => {
                        event.preventDefault();
                        navigate({
                            board_id: task.board_id,
                            view: "kanban",
                            filters: EMPTY_FILTERS,
                            task_id: task.id,
                        });
                    }}
                >
                    <span className="my-task-title">
                        {task.status === "done" && <DoneMark />}
                        <span className="task-number">#{task.number}</span>{" "}
                        {task.title}
                    </span>
                    <span className="my-task-meta">
                        <span className="board-name">
                            # {board_names.get(task.board_id) ?? ""}
                        </span>
                        <PriorityBadge priority={task.priority} />
                        <DueLabel task={task} />
                    </span>
                </a>
            </li>
        );
    }
    return (
        <div className="my-tasks">
            <h1>Việc của tôi</h1>
            {tasks.length === 0 && (
                <p className="empty">
                    Bạn không có việc nào đang làm. Giao việc trong chat bằng
                    "@Trợ lý giao …".
                </p>
            )}
            {BUCKETS.map((bucket) => {
                const in_bucket = tasks.filter(
                    (task) => due_bucket(task, now) === bucket,
                );
                if (in_bucket.length === 0) return null;
                return (
                    <section key={bucket} className={`bucket bucket-${bucket}`}>
                        <h2>
                            {DUE_BUCKET_LABELS[bucket]}{" "}
                            <span className="count">{in_bucket.length}</span>
                        </h2>
                        <ul>{in_bucket.map(task_item)}</ul>
                    </section>
                );
            })}
            {done_tasks.length > 0 && (
                <section className="bucket bucket-done">
                    <h2>
                        Đã xong{" "}
                        <span className="count">{done_tasks.length}</span>
                    </h2>
                    <ul>{done_tasks.map(task_item)}</ul>
                </section>
            )}
        </div>
    );
}
