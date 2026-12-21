<?php

namespace Flarum\CliPhpSubsystem\Upgrade\TwoPointOne;

use Flarum\CliPhpSubsystem\NodeUtil;
use Flarum\CliPhpSubsystem\Upgrade\Replacement;
use Flarum\CliPhpSubsystem\Upgrade\ReplacementResult;
use PhpParser\Node;
use PhpParser\NodeVisitor;
use PhpParser\NodeVisitorAbstract;

/**
 * Takes out the calls to AccessToken::setModel() that registered a token type,
 * and says which token classes they registered, for the AccessToken extender.
 *
 * A call whose model isn't a Foo::class constant is left where it is, as the
 * extender needs to know the class.
 */
class AccessTokens extends Replacement
{
    public const ACCESS_TOKEN = 'Flarum\\Http\\AccessToken';

    protected function run(string $file, string $code, array $ast, array $data): ?ReplacementResult
    {
        $traverser = $this->traverser();

        $traverser->addVisitor(new NodeVisitor\NameResolver(null, [
            'replaceNodes' => false,
        ]));

        $visitor = new class () extends NodeVisitorAbstract {
            /** @var string[] */
            public array $tokens = [];

            public function leaveNode(Node $node)
            {
                if (! $node instanceof Node\Stmt\Expression) {
                    return null;
                }

                $call = $node->expr;

                if (! $call instanceof Node\Expr\StaticCall
                    || ! $call->class instanceof Node\Name
                    || ! $call->name instanceof Node\Identifier
                    || $call->name->toLowerString() !== 'setmodel'
                    || NodeUtil::className($call->class) !== AccessTokens::ACCESS_TOKEN
                    || count($call->args) !== 2) {
                    return null;
                }

                $model = $call->args[1]->value ?? null;

                if (! $model instanceof Node\Expr\ClassConstFetch
                    || ! $model->class instanceof Node\Name
                    || ! $model->name instanceof Node\Identifier
                    || $model->name->toLowerString() !== 'class'
                    || in_array($model->class->toLowerString(), ['self', 'static', 'parent'], true)) {
                    return null;
                }

                $this->tokens[] = NodeUtil::className($model->class);

                return NodeVisitor::REMOVE_NODE;
            }
        };

        $traverser->addVisitor($visitor);

        $ast = $traverser->traverse($ast);

        if (! $visitor->tokens) {
            return null;
        }

        foreach ([self::ACCESS_TOKEN, ...$visitor->tokens] as $class) {
            NodeUtil::dropUnusedImport($ast, $class);
        }

        return new ReplacementResult($ast, ['tokens' => $visitor->tokens]);
    }
}
