# @summary Grafana's MCP server, so that AI agents can query Grafana
#
# Each request comes through Teleport, which adds a JWT that
# identifies the user.  The MCP server sends the JWT to Grafana, which
# verifies it, so each request runs as the user's own Grafana account.
# Tools which make changes in Grafana are disabled.
#
# To use it from Claude Code:
#
#   tsh proxy app grafana-mcp --port 8000
#   claude mcp add --transport http grafana http://127.0.0.1:8000/mcp
#
class kandra::grafana_mcp {
  include zulip::supervisor

  $version = $zulip::common::versions['mcp-grafana']['version']
  # The release tarball contains the binary and its documentation; we
  # install only the binary.
  $bin = "/srv/zulip-mcp-grafana-${version}"
  $port = '8000'
  $arch = $facts['os']['architecture'] ? {
    'amd64'   => 'x86_64',
    'aarch64' => 'arm64',
  }

  zulip::external_dep { 'mcp-grafana':
    version        => $version,
    url            => "https://github.com/grafana/mcp-grafana/releases/download/v${version}/mcp-grafana_Linux_${arch}.tar.gz",
    tarball_prefix => 'mcp-grafana',
    cleanup_after  => [Service[supervisor]],
  }

  kandra::teleport::application { 'grafana-mcp': port => $port }
  file { "${zulip::common::supervisor_conf_dir}/mcp-grafana.conf":
    ensure  => file,
    require => [
      Package[supervisor],
      File[$bin],
      File['/var/log/grafana'],
    ],
    owner   => 'root',
    group   => 'root',
    mode    => '0644',
    content => template('kandra/supervisor/conf.d/mcp-grafana.conf.template.erb'),
    notify  => Service[supervisor],
  }
}
