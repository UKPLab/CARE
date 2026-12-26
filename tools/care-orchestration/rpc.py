"""Extract CARE Python RPC metadata from stdin without importing project code."""
import ast
import json
import re
import sys


def name(node):
    if isinstance(node, ast.Name):
        return node.id
    if isinstance(node, ast.Attribute):
        return name(node.value) + "." + node.attr
    return ""


def literal(node):
    if isinstance(node, ast.Constant) and isinstance(node.value, str):
        if re.fullmatch(r"[a-zA-Z_][\w.:-]*", node.value):
            return node.value
    return ""


class Index(ast.NodeVisitor):
    def __init__(self):
        self.scope = []
        self.rows = []

    def add(self, kind, key, node, summary, *links):
        self.rows.append([kind, key, node.lineno, summary, links])

    def visit_ClassDef(self, node):
        self.scope.append(node.name)
        self.generic_visit(node)
        self.scope.pop()

    def visit_FunctionDef(self, node):
        self.scope.append(node.name)
        qualified = ".".join(self.scope)
        args = node.args
        params = [arg.arg for arg in args.posonlyargs + args.args]
        if args.vararg:
            params.append("*" + args.vararg.arg)
        params.extend(arg.arg for arg in args.kwonlyargs)
        if args.kwarg:
            params.append("**" + args.kwarg.arg)
        signature = qualified + "(" + ", ".join(params) + ")"
        events = []
        for deco in node.decorator_list:
            event = ""
            if name(deco).endswith(".event"):
                event = node.name
            elif isinstance(deco, ast.Call) and name(deco.func).endswith(".on") and deco.args:
                event = literal(deco.args[0])
            if event:
                self.add("rpc", event, deco, "on " + event + " -> " + signature,
                         "event:" + event, "symbol:" + node.name)
                events.append("rpc:" + event)
        kind = "test" if node.name.startswith("test_") else "rpc"
        self.add(kind, node.name, node, "Python " + signature, *events)
        self.generic_visit(node)
        self.scope.pop()

    visit_AsyncFunctionDef = visit_FunctionDef

    def env(self, node, arg):
        key = literal(arg)
        if key:
            self.add("infra", key, node, "Python environment " + key)

    def visit_Subscript(self, node):
        if name(node.value) in ("os.environ", "environ"):
            self.env(node, node.slice)
        self.generic_visit(node)

    def visit_Call(self, node):
        fn = name(node.func)
        if node.args and fn in ("os.getenv", "getenv", "os.environ.get", "environ.get"):
            self.env(node, node.args[0])
        if fn.endswith(".emit") and node.args:
            event = literal(node.args[0])
            if event:
                self.add("rpc", event, node, ".".join(self.scope) + " emit " + event,
                         "event:" + event)
        self.generic_visit(node)


if __name__ == "__main__":
    index = Index()
    index.visit(ast.parse(sys.stdin.buffer.read().decode("utf-8-sig")))
    print(json.dumps(index.rows))
