# @summary Stores logs from all hosts, for querying from Grafana
#
# The loki_s3_bucket secret turns this on.  Loki keeps its data in
# that bucket, and only temporary data on the local disk.
#
class kandra::loki {
  $s3_bucket = zulipsecret('secrets', 'loki_s3_bucket', '')
  if $s3_bucket != '' {
    include zulip::supervisor

    $version = $zulip::common::versions['loki']['version']
    # The release zip contains only the binary, so it is installed
    # directly at the versioned path.
    $bin = "/srv/zulip-loki-${version}"
    $data_dir = '/var/lib/loki'
    $retention_period = zulipconf('loki', 'retention_period', '30d')

    zulip::external_dep { 'loki':
      version        => $version,
      url            => "https://github.com/grafana/loki/releases/download/v${version}/loki-linux-${zulip::common::goarch}.zip",
      tarball_prefix => "loki-linux-${zulip::common::goarch}",
      cleanup_after  => [Service[supervisor]],
    }

    group { 'loki':
      ensure => present,
      gid    => '1090',
    }
    user { 'loki':
      ensure     => present,
      uid        => '1090',
      gid        => '1090',
      shell      => '/bin/bash',
      home       => '/nonexistent',
      managehome => false,
    }
    file { $data_dir:
      ensure  => directory,
      owner   => 'loki',
      group   => 'loki',
      require => [ User[loki], Group[loki] ],
    }
    file { '/etc/loki':
      ensure => directory,
      owner  => 'root',
      group  => 'root',
      mode   => '0755',
    }
    file { '/etc/loki/loki.yaml':
      ensure  => file,
      owner   => 'root',
      group   => 'root',
      mode    => '0644',
      content => template('kandra/loki.yaml.template.erb'),
      notify  => Exec['restart loki'],
    }
    exec { 'restart loki':
      command     => 'supervisorctl restart loki',
      require     => Service[supervisor],
      refreshonly => true,
    }

    file { "${zulip::common::supervisor_conf_dir}/loki.conf":
      ensure  => file,
      require => [
        Package[supervisor],
        File[$bin],
        File[$data_dir],
        File['/etc/loki/loki.yaml'],
      ],
      owner   => 'root',
      group   => 'root',
      mode    => '0644',
      content => template('kandra/supervisor/conf.d/loki.conf.template.erb'),
      notify  => Service[supervisor],
    }

    # Nagios runs this over SSH; see check_loki_ingestion in
    # puppet/kandra/files/nagios4/commands.cfg
    file { "${zulip::common::nagios_plugins_dir}/kandra_loki":
      require => Package[$zulip::common::nagios_plugins],
      recurse => true,
      purge   => true,
      owner   => 'root',
      group   => 'root',
      mode    => '0755',
      source  => 'puppet:///modules/kandra/nagios_plugins/kandra_loki',
    }

    # Hosts upload their logs to an S3 bucket, which sends a
    # notification of each new file to this SQS queue.
    $ship_logs_sqs_url = zulipsecret('secrets', 'ship_logs_sqs_url', '')
    if $ship_logs_sqs_url != '' {
      include kandra::vector
      concat::fragment { 'vector_loki':
        target  => $kandra::vector::conf,
        order   => '50',
        content => template('kandra/vector_loki.toml.template.erb'),
      }

      # The ALBs write their access logs to another S3 bucket, which
      # sends a notification of each new file to this SQS queue.  These
      # lines go to Loki through the sink in vector_loki.toml.
      $alb_logs_sqs_url = zulipsecret('secrets', 'alb_logs_sqs_url', '')
      if $alb_logs_sqs_url != '' {
        concat::fragment { 'vector_loki_alb':
          target  => $kandra::vector::conf,
          order   => '50',
          content => template('kandra/vector_loki_alb.toml.template.erb'),
        }
      }
    }
  }
}
