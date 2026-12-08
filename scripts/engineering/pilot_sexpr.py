"""Small lossless-token S-expression codec for reviewed KiCad library assets."""

import json
import re


class Atom(str):
    pass


def loads(text):
    stack, root = [], None
    for token in re.finditer(r'"(?:\\.|[^"\\])*"|[()]|[^\s()]+', text):
        value = token.group()
        if value == "(":
            node = []
            if stack:
                stack[-1].append(node)
            else:
                if root is not None:
                    raise ValueError("Multiple S-expression roots")
                root = node
            stack.append(node)
        elif value == ")":
            if not stack:
                raise ValueError("Unbalanced expression")
            stack.pop()
        else:
            if not stack:
                raise ValueError("Atom outside expression")
            stack[-1].append(
                json.loads(value) if value.startswith('"') else Atom(value)
            )
    if stack or root is None:
        raise ValueError("Incomplete expression")
    return root


def dumps(node):
    if isinstance(node, list):
        return "(" + " ".join(dumps(value) for value in node) + ")"
    if isinstance(node, Atom):
        return str(node)
    if isinstance(node, str):
        return json.dumps(node, ensure_ascii=False)
    return str(node)


def children(node, name):
    return [
        item for item in node[1:] if isinstance(item, list) and item and item[0] == name
    ]


def child(node, name, default=None):
    return next(iter(children(node, name)), default)
