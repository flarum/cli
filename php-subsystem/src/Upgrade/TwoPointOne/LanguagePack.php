<?php

namespace Flarum\CliPhpSubsystem\Upgrade\TwoPointOne;

use Flarum\CliPhpSubsystem\NodeUtil;
use Flarum\CliPhpSubsystem\Upgrade\Replacement;
use Flarum\CliPhpSubsystem\Upgrade\ReplacementResult;
use PhpParser\Node;
use PhpParser\NodeVisitor;
use PhpParser\NodeVisitorAbstract;

/**
 * Declares a language pack's code, title and direction on its extender, with
 * code(), title() and direction(), rather than under "extra.flarum-locale" in
 * composer.json.
 *
 * The calls are added as text, each on its own line below the extender, so the
 * rest of extend.php keeps its layout. A call the extender already makes is
 * not added again.
 *
 * Returns the extenders it found: those it declared the locale on, and any
 * other class named like a language pack, which may not have these methods.
 */
class LanguagePack extends Replacement
{
    /** The extenders known to have code(), title() and direction(). */
    public const EXTENDERS = [
        'Flarum\\Extend\\LanguagePack',
        'FlarumLang\\Utils\\Extend\\LanguagePackWithVariants',
    ];

    protected function run(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $locale = $data['locale'] ?? [];

        $calls = array_filter([
            'code' => $locale['code'] ?? null,
            'title' => $locale['title'] ?? null,
            'direction' => $locale['direction'] ?? null,
        ], fn ($value) => is_string($value) && $value !== '');

        $traverser = $this->traverser();

        $traverser->addVisitor(new NodeVisitor\NameResolver(null, ['replaceNodes' => false]));
        $traverser->addVisitor(new NodeVisitor\ParentConnectingVisitor());

        $visitor = new class () extends NodeVisitorAbstract {
            /** @var Node\Expr\New_[] */
            public array $known = [];

            /** @var string[] */
            public array $others = [];

            public function enterNode(Node $node)
            {
                if (! $node instanceof Node\Expr\New_ || ! $node->class instanceof Node\Name) {
                    return null;
                }

                $class = NodeUtil::className($node->class);

                if (in_array($class, LanguagePack::EXTENDERS, true)) {
                    $this->known[] = $node;
                } elseif (str_contains($node->class->getLast(), 'LanguagePack')) {
                    $this->others[] = $class;
                }

                return null;
            }
        };

        $traverser->addVisitor($visitor);
        $traverser->traverse($ast);

        $converted = [];
        $edits = [];

        foreach ($visitor->known as $new) {
            $converted[] = NodeUtil::className($new->class);

            $missing = array_diff_key($calls, array_flip($this->calledOn($new)));

            if (! $missing) {
                continue;
            }

            $start = $new->getStartFilePos();
            $end = $new->getEndFilePos() + 1;
            $chain = $this->chain($code, $start, $missing);

            $top = $this->chainEnd($new);

            if ($top !== $new) {
                // Already (new X())->…: the calls go at the end of the chain.
                $after = $top->getEndFilePos() + 1;
                $edits[] = [$after, $after, $chain];
            } else {
                $edits[] = [$start, $end, '(' . substr($code, $start, $end - $start) . ')' . $chain];
            }
        }

        if (! $converted && ! $visitor->others) {
            return null;
        }

        usort($edits, fn ($a, $b) => $b[0] <=> $a[0]);

        foreach ($edits as [$from, $to, $text]) {
            $code = substr($code, 0, $from) . $text . substr($code, $to);
        }

        return new ReplacementResult($code, [
            'converted' => array_values(array_unique($converted)),
            'others' => array_values(array_unique($visitor->others)),
        ]);
    }

    /** The methods called on the extender, as in (new X())->code('en'). */
    private function calledOn(Node\Expr\New_ $new): array
    {
        $methods = [];
        $node = $new;

        while (($parent = $node->getAttribute('parent')) instanceof Node\Expr\MethodCall && $parent->var === $node) {
            if ($parent->name instanceof Node\Identifier) {
                $methods[] = $parent->name->toLowerString();
            }

            $node = $parent;
        }

        return $methods;
    }

    /** The last method call chained on the extender, or the extender itself. */
    private function chainEnd(Node\Expr\New_ $new): Node\Expr
    {
        $node = $new;

        while (($parent = $node->getAttribute('parent')) instanceof Node\Expr\MethodCall && $parent->var === $node) {
            $node = $parent;
        }

        return $node;
    }

    /** The method calls, each on its own line, indented one level below the line of the extender. */
    private function chain(string $code, int $position, array $calls): string
    {
        $lineStart = strrpos(substr($code, 0, $position), "\n");
        $lineStart = $lineStart === false ? 0 : $lineStart + 1;
        preg_match('/^[\t ]*/', substr($code, $lineStart), $indent);

        $unit = preg_match('/^\t/m', $code) && ! preg_match('/^ {2,}\S/m', $code) ? "\t" : '    ';

        $chain = '';

        foreach ($calls as $method => $value) {
            $chain .= "\n" . $indent[0] . $unit . '->' . $method . "('" . addcslashes($value, "'\\") . "')";
        }

        return $chain;
    }
}
