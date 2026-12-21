# @summary Prometheus metrics from the nginx access log
#
class kandra::prometheus::nginx_logs {
  include kandra::prometheus::base
  include kandra::vector
  include zulip::supervisor

  $realm_names_regex = zulipconf('grok_exporter', 'realm_names_regex', '__impossible__')

  # Vector keeps its read position in the log file here.
  $data_dir = '/var/lib/vector'
  file { $data_dir:
    ensure  => directory,
    owner   => 'zulip',
    group   => 'zulip',
    mode    => '0755',
    require => User['zulip'],
    before  => Concat[$kandra::vector::conf],
  }

  concat::fragment { 'vector_nginx_logs':
    target  => $kandra::vector::conf,
    order   => '50',
    content => template('kandra/vector_nginx_logs.toml.template.erb'),
  }

  kandra::teleport::prometheus_app { 'nginx_logs': port => '9144' }

  # grok_exporter, which used the same port, is replaced by the above.
  file { [
    "${zulip::common::supervisor_conf_dir}/prometheus_grok_exporter.conf",
    '/etc/grok_exporter.yaml',
  ]:
    ensure => absent,
    before => Concat[$kandra::vector::conf],
    notify => Service[supervisor],
  }
  file { '/srv/zulip-grok_exporter-1.0.0.RC5':
    ensure  => absent,
    recurse => true,
    force   => true,
    require => Service[supervisor],
  }
}
