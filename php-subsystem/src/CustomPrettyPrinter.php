<?php

namespace Flarum\CliPhpSubsystem;

use PhpParser\Node;
use PhpParser\Node\Expr;
use PhpParser\PrettyPrinter\Standard;

class CustomPrettyPrinter extends Standard
{
    /**
     * The indentation the code uses for one level: a tab, or its first
     * indented line's spaces. Four spaces when nothing is indented.
     */
    public static function indentOf(string $code): string
    {
        if (! preg_match('/^([\t ]+)\S/m', $code, $match)) {
            return '    ';
        }

        if ($match[1][0] === "\t") {
            return "\t";
        }

        $spaces = strlen($match[1]);

        return str_repeat(' ', $spaces >= 2 && $spaces <= 8 && ! str_contains($match[1], "\t") ? $spaces : 4);
    }

    /**
     * Each call of a chain on its own line, one level deeper than the line the
     * chain starts on.
     *
     * @todo this is just a temporary solution, we should look into formatters such as php cs fixer
     */
    protected function pExpr_MethodCall(Expr\MethodCall $node): string {
        $var = $this->pDereferenceLhs($node->var);

        $this->indent();
        $call = $this->nl . '->' . $this->pObjectProperty($node->name) . '(' . $this->pMaybeMultiline($node->args) . ')';
        $this->outdent();

        return $var . $call;
    }

    /**
     * An array of extenders has one per line, as extend.php does, even when
     * it is printed anew, such as when it was empty.
     */
    protected function pExpr_Array(Expr\Array_ $node): string {
        if ($node->items && $this->holdsExtenders($node)) {
            $open = $node->getAttribute('kind') === Expr\Array_::KIND_LONG ? 'array(' : '[';
            $close = $open === '[' ? ']' : ')';

            return $open . $this->pCommaSeparatedMultiline($node->items, true) . $this->nl . $close;
        }

        return parent::pExpr_Array($node);
    }

    /**
     * A list of one item is on its own line when a line break comes right
     * before the item, as in an extend.php that returns one extender. The
     * parser's own test needs two items, so a second extender would otherwise
     * be put on the line of the first.
     */
    protected function isMultiline(array $nodes): bool {
        $nodes = array_values(array_filter($nodes));

        if (count($nodes) === 1 && $nodes[0] instanceof Node) {
            $start = $nodes[0]->getStartTokenPos();

            foreach ($nodes[0]->getComments() as $comment) {
                $start = min($start, $comment->getStartTokenPos());
            }

            return $start > 0 && str_contains($this->origTokens->getTokenCode($start - 1, $start, 0), "\n");
        }

        return parent::isMultiline($nodes);
    }

    /** Whether every item of the array is an extender: new X(), or a chain of calls on one. */
    private function holdsExtenders(Expr\Array_ $node): bool {
        foreach ($node->items as $item) {
            $value = $item?->value;

            while ($value instanceof Expr\MethodCall) {
                $value = $value->var;
            }

            if (! $value instanceof Expr\New_ || $item->key !== null) {
                return false;
            }
        }

        return true;
    }
}
