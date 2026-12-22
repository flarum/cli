<?php

namespace Flarum\CliPhpSubsystem\Upgrade\TwoPointOne;

use Flarum\CliPhpSubsystem\NodeUtil;
use Flarum\CliPhpSubsystem\Upgrade\Replacement;
use Flarum\CliPhpSubsystem\Upgrade\ReplacementResult;
use PhpParser\Node;
use PhpParser\NodeVisitor;
use PhpParser\NodeVisitorAbstract;

/**
 * Finds the notification blueprints that are emailed, and the type each one's
 * getType() returns. Changes nothing.
 *
 * Returns `types`, the types found, and `unknown`, the blueprints whose
 * getType() doesn't return a string literal.
 */
class MailableTypes extends Replacement
{
    public const MAILABLE = 'Flarum\\Notification\\MailableInterface';

    protected function run(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $traverser = $this->traverser();

        $traverser->addVisitor(new NodeVisitor\NameResolver(null, ['replaceNodes' => false]));

        $visitor = new class () extends NodeVisitorAbstract {
            /** @var string[] */
            public array $types = [];

            /** @var string[] */
            public array $unknown = [];

            public function enterNode(Node $node)
            {
                if (! $node instanceof Node\Stmt\Class_) {
                    return null;
                }

                $mailable = false;

                foreach ($node->implements as $interface) {
                    if (NodeUtil::className($interface) === MailableTypes::MAILABLE) {
                        $mailable = true;
                    }
                }

                if (! $mailable) {
                    return null;
                }

                $method = $node->getMethod('getType');
                $returns = $method?->stmts ? array_values(array_filter($method->stmts, fn ($stmt) => $stmt instanceof Node\Stmt\Return_)) : [];

                if (count($returns) === 1 && $returns[0]->expr instanceof Node\Scalar\String_) {
                    $this->types[] = $returns[0]->expr->value;
                } else {
                    $this->unknown[] = $node->namespacedName?->toString() ?? (string) $node->name;
                }

                return null;
            }
        };

        $traverser->addVisitor($visitor);
        $traverser->traverse($ast);

        if (! $visitor->types && ! $visitor->unknown) {
            return null;
        }

        return new ReplacementResult($code, ['types' => $visitor->types, 'unknown' => $visitor->unknown]);
    }
}
